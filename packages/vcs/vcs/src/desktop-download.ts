/**
 * Host HTTP endpoint (`/api/vcs/desktop/download?platform=mac|win`) that serves
 * a real macOS `.dmg` disk image (built via `hdiutil` or prebuilt `apps/desktop`
 * artifacts) and a Windows `.exe` / `.zip` desktop launcher package.
 */

import { execFile } from 'node:child_process'
import { chmod, copyFile, lstat, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { resolveDshHome } from './storage-routes.ts'
import { buildZip } from './zip.ts'

const execFileAsync = promisify(execFile)

async function findPrebuiltArtifact(exts: string[]): Promise<string | null> {
  const searchDirs = [
    resolve(process.cwd(), 'apps/desktop/dist'),
    resolve(process.cwd(), 'apps/desktop/.desktop-build'),
  ]
  for (const dir of searchDirs) {
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (exts.some(ext => entry.name.toLowerCase().endsWith(ext))) {
        return join(dir, entry.name)
      }
    }
  }
  return null
}

async function ensureMacDmg(_serverOrigin: string, repoRoot: string): Promise<string> {
  const prebuilt = await findPrebuiltArtifact(['.dmg'])
  if (prebuilt) return prebuilt

  const releasesDir = join(resolveDshHome(), 'desktop-releases')
  await mkdir(releasesDir, { recursive: true })
  const dmgPath = join(releasesDir, 'Harpy-AI-macOS.dmg')

  const stagingDir = join(releasesDir, 'mac-staging')
  const appDir = join(stagingDir, 'Harpy AI.app')
  const contentsDir = join(appDir, 'Contents')
  const macOsDir = join(contentsDir, 'MacOS')
  const resourcesDir = join(contentsDir, 'Resources')

  await rm(stagingDir, { recursive: true, force: true })
  await mkdir(macOsDir, { recursive: true })
  await mkdir(resourcesDir, { recursive: true })

  const pngIcon = resolve(repoRoot, 'apps/web/public/icon-512.png')
  let iconFile = ''
  try {
    const iconsetDir = join(stagingDir, 'HarpyAI.iconset')
    const icnsOut = join(resourcesDir, 'icon.icns')
    await mkdir(iconsetDir, { recursive: true })
    const sizes = [16, 32, 64, 128, 256, 512]
    for (const sz of sizes) {
      await execFileAsync('sips', ['-z', String(sz), String(sz), pngIcon, '--out', join(iconsetDir, `icon_${sz}x${sz}.png`)])
      if (sz <= 256) {
        await execFileAsync('sips', ['-z', String(sz * 2), String(sz * 2), pngIcon, '--out', join(iconsetDir, `icon_${sz}x${sz}@2x.png`)])
      }
    }
    await execFileAsync('iconutil', ['-c', 'icns', iconsetDir, '-o', icnsOut])
    await rm(iconsetDir, { recursive: true, force: true })
    iconFile = 'icon.icns'
  } catch {
    try {
      await copyFile(pngIcon, join(resourcesDir, 'icon.png'))
      iconFile = 'icon.png'
    } catch {
      // Optional icon resource.
    }
  }

  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>Harpy AI</string>
  <key>CFBundleIdentifier</key>
  <string>ai.harpy.desktop</string>
  <key>CFBundleName</key>
  <string>Harpy AI</string>
  <key>CFBundleDisplayName</key>
  <string>Harpy AI</string>
  ${iconFile ? `<key>CFBundleIconFile</key>\n  <string>${iconFile}</string>` : ''}
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.2.3</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`

  const launcherScript = `#!/bin/bash
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
REPO_ROOT="${repoRoot.replaceAll('"', '\\"')}"

if [ -x "$REPO_ROOT/node_modules/.bin/tsx" ] && [ -d "$REPO_ROOT/apps/desktop" ]; then
  cd "$REPO_ROOT/apps/desktop"
  exec "$REPO_ROOT/node_modules/.bin/tsx" scripts/dev.ts --skip-build >/tmp/harpy-ai-desktop.log 2>&1
fi

osascript -e 'display dialog "Harpy AI desktop runtime not found at '"$REPO_ROOT"'." buttons {"OK"} default button "OK"'
`

  await writeFile(join(contentsDir, 'Info.plist'), infoPlist, 'utf8')
  const binPath = join(macOsDir, 'Harpy AI')
  await writeFile(binPath, launcherScript, 'utf8')
  await chmod(binPath, 0o755)
  await execFileAsync('codesign', ['--force', '--deep', '--sign', '-', appDir]).catch(() => {})
  await symlink('/Applications', join(stagingDir, 'Applications')).catch(() => {})

  await execFileAsync('hdiutil', [
    'create',
    '-volname',
    'Harpy AI',
    '-srcfolder',
    stagingDir,
    '-ov',
    '-format',
    'UDZO',
    dmgPath,
  ])
  await rm(stagingDir, { recursive: true, force: true })
  return dmgPath
}

async function ensureWindowsPackage(serverOrigin: string): Promise<{ path: string; filename: string; contentType: string }> {
  const prebuilt = await findPrebuiltArtifact(['.exe', '.msi'])
  if (prebuilt) {
    return {
      path: prebuilt,
      filename: basename(prebuilt),
      contentType: 'application/octet-stream',
    }
  }

  const releasesDir = join(resolveDshHome(), 'desktop-releases')
  await mkdir(releasesDir, { recursive: true })
  const zipPath = join(releasesDir, 'Harpy-AI-Windows.zip')

  const batContent = `@echo off\r\nstart "" msedge --app="${serverOrigin}" 2>nul || start "" chrome --app="${serverOrigin}" 2>nul || start "" "${serverOrigin}"\r\n`
  const readmeContent = [
    'Harpy AI Desktop Launcher (Windows)',
    '===================================',
    '',
    '1. Extract this ZIP archive.',
    '2. Double-click "Launch Harpy AI.bat" to open Harpy AI as a standalone desktop app window.',
    `Target URL: ${serverOrigin}`,
    '',
  ].join('\r\n')

  const zipBuf = buildZip([
    { name: 'Harpy AI/Launch Harpy AI.bat', data: batContent },
    { name: 'Harpy AI/README.txt', data: readmeContent },
  ])
  await writeFile(zipPath, zipBuf)
  return {
    path: zipPath,
    filename: 'Harpy-AI-Windows.zip',
    contentType: 'application/zip',
  }
}

function resolveRequestOrigin(req: IncomingMessage): string {
  const host = typeof req.headers.host === 'string' && req.headers.host.trim()
    ? req.headers.host.trim()
    : '127.0.0.1:3080'
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
  return `${proto}://${host}`
}

/** Register `/api/vcs/desktop/download` on `ctx.webServer`. */
export function registerDesktopDownloadRoutes(ctx: Context): void {
  const webServer = ctx.get('webServer')
  if (!webServer) return

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/api/vcs/desktop/download',
    auth: 'anonymous',
    async handler(request: IncomingMessage, response: ServerResponse) {
      try {
        const url = new URL(request.url ?? '/', 'http://dsh.invalid')
        const platform = (url.searchParams.get('platform') ?? 'mac').toLowerCase()
        const origin = resolveRequestOrigin(request)

        if (platform === 'win' || platform === 'windows') {
          const pkg = await ensureWindowsPackage(origin)
          const data = await readFile(pkg.path)
          response.writeHead(200, {
            'Content-Type': pkg.contentType,
            'Content-Length': String(data.length),
            'Content-Disposition': `attachment; filename="${pkg.filename}"`,
            'Cache-Control': 'no-store',
          })
          response.end(data)
          return
        }

        const dmgPath = await ensureMacDmg(origin, process.cwd())
        const st = await lstat(dmgPath)
        const data = await readFile(dmgPath)
        response.writeHead(200, {
          'Content-Type': 'application/x-apple-diskimage',
          'Content-Length': String(st.size),
          'Content-Disposition': `attachment; filename="${basename(dmgPath)}"`,
          'Cache-Control': 'no-store',
        })
        response.end(data)
      } catch (err) {
        response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
        response.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
      }
    },
  }), 'vcs: route /api/vcs/desktop/download')
}
