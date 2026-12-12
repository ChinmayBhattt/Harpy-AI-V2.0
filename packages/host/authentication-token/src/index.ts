/** Default token authentication, HTTP exchanges, and entry URL contribution. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-credentials'
import { CONNECT_PATH } from '@deepseek-ai/dsh-client-connection'
import type { ConnectionTrustRequest, PeerScope } from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { BrowserAuth } from './browser-auth.ts'

/** Stable plugin name. */
export const name = 'host-authentication-token'
/** Services owning request admission and the persistent signing key. */
export const inject = ['connection', 'connection.authentication', 'credentials']

/** Default browser and API cookie lifetime. */
export interface Config {
  /** Absolute cookie lifetime in days; default 30. */
  cookieMaxAgeDays: number
}

/** Validate cookie lifetime before preparing the token implementation. */
export const Config: z<Config> = z.object({
  cookieMaxAgeDays: z.natural().min(1).default(30),
})

interface SupabaseSettings {
  readonly url: string
  readonly publishableKey: string
  readonly secretKey: string | undefined
}

function readEnvFallback(name: string): string | undefined {
  const direct = process.env[name]?.trim()
  if (direct) return direct
  const envPath = resolve(process.cwd(), '.env')
  if (!existsSync(envPath)) return undefined
  try {
    const content = readFileSync(envPath, 'utf8')
    for (const rawLine of content.split(/\r?\n/u)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq <= 0) continue
      if (line.slice(0, eq).trim() !== name) continue
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/gu, '')
      if (val) return val
    }
  } catch (_readError) {
    // Missing or unreadable .env falls back to process environment alone.
  }
  return undefined
}

function resolveSupabaseSettings(): SupabaseSettings | undefined {
  const url = readEnvFallback('SUPABASE_URL')?.replace(/\/+$/u, '')
  const publishableKey = readEnvFallback('SUPABASE_PUBLISHABLE_KEY')
  if (!url || !publishableKey) return undefined
  return { url, publishableKey, secretKey: readEnvFallback('SUPABASE_SECRET_KEY') }
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    total += buf.length
    if (total > 65_536) return undefined
    chunks.push(buf)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch (_jsonError) {
    return undefined
  }
}

function writeJson(response: ServerResponse, status: number, body: Record<string, unknown>, cookies?: string[]): void {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    ...cookies && cookies.length > 0 ? { 'set-cookie': cookies } : {},
  })
  response.end(payload)
}

function supabaseErrorMessage(data: Record<string, unknown> | undefined, fallback: string): string {
  if (data === undefined) return fallback
  for (const key of ['msg', 'error_description', 'message', 'error']) {
    const value = data[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return fallback
}

interface UserProfileData {
  id?: string | undefined
  email?: string | undefined
  name?: string | undefined
  username?: string | undefined
  about?: string | undefined
  avatar?: string | undefined
}

function encodeProfileCookie(
  profile: UserProfileData | undefined,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const payload = profile === undefined ? '' : encodeURIComponent(JSON.stringify({
    ...typeof profile.id === 'string' && profile.id ? { id: profile.id } : {},
    ...typeof profile.email === 'string' && profile.email ? { email: profile.email } : {},
    ...typeof profile.name === 'string' && profile.name ? { name: profile.name } : {},
    ...typeof profile.username === 'string' && profile.username ? { username: profile.username } : {},
    ...typeof profile.about === 'string' && profile.about ? { about: profile.about } : {},
    ...typeof profile.avatar === 'string' && profile.avatar ? { avatar: profile.avatar } : {},
  }))
  return `dsh-sb-profile=${payload}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure ? '; Secure' : ''}`
}

function readProfileCookie(rawCookie: string | undefined): UserProfileData | undefined {
  if (!rawCookie) return undefined
  for (const part of rawCookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    if (part.slice(0, eq).trim() === 'dsh-sb-profile') {
      const raw = part.slice(eq + 1).trim()
      if (!raw) return undefined
      try {
        const parsed = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>
        return {
          ...typeof parsed.id === 'string' ? { id: parsed.id } : {},
          ...typeof parsed.email === 'string' ? { email: parsed.email } : {},
          ...typeof parsed.name === 'string' ? { name: parsed.name } : {},
          ...typeof parsed.username === 'string' ? { username: parsed.username } : {},
          ...typeof parsed.about === 'string' ? { about: parsed.about } : {},
          ...typeof parsed.avatar === 'string' ? { avatar: parsed.avatar } : {},
        }
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

async function syncProfileToSupabase(supabase: SupabaseSettings, profile: UserProfileData): Promise<void> {
  if (!profile.id) return
  const key = supabase.secretKey ?? supabase.publishableKey
  try {
    await fetch(`${supabase.url}/rest/v1/profiles?on_conflict=id`, {
      method: 'POST',
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        id: profile.id,
        ...profile.email ? { email: profile.email } : {},
        ...profile.name ? { name: profile.name } : {},
        ...profile.username ? { username: profile.username } : {},
        ...profile.about !== undefined ? { about: profile.about } : {},
        ...profile.avatar ? { avatar_url: profile.avatar } : {},
        updated_at: new Date().toISOString(),
      }),
    })
  } catch {
    // Non-blocking sync; local cookie remains authoritative if table is not created yet.
  }
}

async function syncActivityToSupabase(
  supabase: SupabaseSettings,
  userId: string | undefined,
  days: Record<string, number>,
): Promise<void> {
  if (!userId) return
  const rows = Object.entries(days).map(([activity_date, tokens]) => ({
    user_id: userId,
    activity_date,
    tokens,
    updated_at: new Date().toISOString(),
  }))
  if (rows.length === 0) return
  const key = supabase.secretKey ?? supabase.publishableKey
  try {
    await fetch(`${supabase.url}/rest/v1/token_activity?on_conflict=user_id,activity_date`, {
      method: 'POST',
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify(rows),
    })
  } catch {
    // Non-blocking sync.
  }
}

function collectTokenActivity(): Record<string, number> {
  const counts: Record<string, number> = {}
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  const sessionsDir = join(dshHome, 'sessions')
  if (!existsSync(sessionsDir)) return counts
  const walk = (dir: string, depth: number): void => {
    if (depth > 3) return
    let entries: string[]
    try { entries = readdirSync(dir) } catch { return }
    for (const name of entries) {
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (st.isDirectory()) walk(full, depth + 1)
        else if (st.isFile() && (name.endsWith('.jsonl') || name.endsWith('.jsonl.zstd'))) {
          const d = new Date(st.mtimeMs)
          const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
          const divisor = name.endsWith('.jsonl.zstd') ? 18 : 120
          const tokens = Math.max(50, Math.round(st.size / divisor))
          counts[day] = (counts[day] ?? 0) + tokens
        }
      } catch {
        // Skip unreadable session entries.
      }
    }
  }
  walk(sessionsDir, 0)
  return counts
}

/**
 * Register the token provider and its optional Web transport integration.
 * @param ctx - plugin scope owning the shared Peer and registrations.
 * @param config - validated browser and API cookie lifetime.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const auth = await BrowserAuth.create(ctx[Context.root], ctx.credentials, config.cookieMaxAgeDays)
  const supabase = resolveSupabaseSettings()
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const apiPeers = new Map<PeerScope['id'], PeerScope>()
  ctx.connection.authentication.register({
    authenticate(request) {
      const secure = ctx.get('webServer')?.protocol === 'https:'
      if (auth.isAuthenticated(request, secure)) return peer
      const id = auth.authenticateApi(request, secure)
      return id === undefined ? undefined : apiPeers.get(id)
    },
  })
  ctx.inject(['webServer'], (webCtx) => {
    let active = true
    const sockets = new Map<PeerScope, () => Promise<void>>()
    webCtx.effect(() => async () => {
      active = false
      apiPeers.clear()
      await Promise.all([...sockets.values()].map(release => release()))
    }, 'host-authentication-token: API sockets')
    webCtx.on('webserver/request', async (request, response, next) => {
      const facts: ConnectionTrustRequest = request
      if (facts.socket?.destroyed || response.destroyed || facts.signal?.aborted) return
      if (!active) { await next(); return }
      const url = new URL(request.url ?? '/', 'http://dsh.invalid')
      if (supabase !== undefined) {
        if (url.pathname === '/login' && request.method === 'GET') {
          const loginHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in — Harpy AI</title>
<style>
:root{color-scheme:dark;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;background:#121010;color:#F2E9D8}
body{margin:0;min-height:100dvh;background:radial-gradient(circle at 50% 15%,rgba(200,162,90,0.08),transparent 55%),#121010}
.page{display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:100dvh;padding:24px 16px}
.card{display:flex;flex-direction:column;gap:16px;box-sizing:border-box;width:100%;max-width:400px;padding:28px;border:1px solid rgba(212,176,106,0.2);border-radius:16px;background:#1A1614;box-shadow:0 24px 60px rgba(0,0,0,0.55)}
.top{display:flex;align-items:center;justify-content:space-between}
.brand{display:flex;align-items:center;gap:10px}
.brand-name{font-size:18px;font-weight:600;letter-spacing:-0.01em;color:#F2E9D8}
.back{color:#BCAE99;font-size:13px;text-decoration:none}
.back:hover{color:#F2E9D8}
h1{margin:0;font-size:20px;line-height:1.3;font-weight:600;color:#F2E9D8}
p{margin:0;font-size:14px;line-height:1.5}
.description{color:#BCAE99;font-size:13px}
.tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:4px;border-radius:10px;background:#121010;border:1px solid rgba(212,176,106,0.12)}
.tab{min-height:36px;border-radius:7px;font-size:13px;font-weight:500;background:transparent;color:#948673;border:0;cursor:pointer}
.tab[aria-selected="true"]{background:#2A231E;color:#F2E9D8}
form{display:flex;flex-direction:column;gap:12px}
.field{display:flex;flex-direction:column;gap:6px}
label{font-size:13px;font-weight:500;color:#BCAE99}
input,button[type="submit"]{box-sizing:border-box;min-height:44px;padding:10px 12px;font:inherit;font-size:14px;line-height:1.5;border-radius:8px}
input{width:100%;color:#F2E9D8;background:#121010;border:1px solid rgba(212,176,106,0.18);outline:none}
input::placeholder{color:#756858;opacity:1}
input:focus{border-color:#C8A25A}
.error{font-size:13px;line-height:1.5;color:#f25a5a}
.error:empty{display:none}
.success{font-size:13px;line-height:1.5;color:#D4B06A;padding:10px 12px;border-radius:8px;background:rgba(200,162,90,0.1);border:1px solid rgba(200,162,90,0.28)}
.success:empty{display:none}
button[type="submit"]{cursor:pointer;font-weight:600;color:#121010;background:#C8A25A;border:0;margin-top:4px}
button[type="submit"]:disabled{cursor:wait;opacity:.6}
button[type="submit"]:not(:disabled):hover{background:#D4B06A}
.divider{display:flex;align-items:center;gap:10px;color:#756858;font-size:12px;margin:2px 0}
.divider::before,.divider::after{content:"";flex:1;height:1px;background:rgba(212,176,106,0.16)}
.oauth-btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:44px;padding:10px 12px;font:inherit;font-size:14px;font-weight:500;color:#F2E9D8;background:#121010;border:1px solid rgba(212,176,106,0.22);border-radius:8px;cursor:pointer;box-sizing:border-box}
.oauth-btn:hover:not(:disabled){background:#25201D;border-color:rgba(212,176,106,0.4)}
</style></head>
<body><main class="page"><section class="card">
<div class="top"><div class="brand"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.53 4.94Q6.55 4.82 7.14 5.15Q7.72 5.48 8.52 5.80Q9.31 6.13 10.29 6.41Q11.28 6.69 11.98 6.81Q12.68 6.93 13.71 6.93Q14.74 6.93 14.22 6.79Q13.71 6.65 13.19 6.36Q12.68 6.08 12.26 5.69Q11.84 5.29 11.77 5.15Q11.70 5.01 12.37 5.24Q13.05 5.48 14.17 5.59Q15.30 5.71 15.97 5.90Q16.65 6.08 17.05 6.29Q17.45 6.51 17.82 6.83Q18.20 7.16 18.50 7.60Q18.80 8.05 18.97 8.56Q19.13 9.08 19.13 9.43Q19.13 9.78 18.94 9.40Q18.76 9.03 18.36 8.68Q17.96 8.33 17.33 8.12Q16.70 7.91 16.23 7.91Q15.76 7.91 16.16 8.10Q16.56 8.28 16.75 8.49Q16.93 8.70 16.28 8.75Q15.62 8.80 14.97 9.17Q14.31 9.54 14.10 9.59Q13.89 9.64 14.88 9.62Q15.86 9.59 15.69 10.18Q15.53 10.76 15.27 11.16Q15.02 11.56 14.60 12.00Q14.17 12.44 13.17 13.22Q12.16 13.99 11.37 14.81Q10.57 15.62 10.01 16.61Q9.45 17.59 9.29 18.34Q9.12 19.08 9.54 18.31Q9.97 17.54 10.36 17.14Q10.76 16.75 11.11 16.51Q11.46 16.28 12.37 15.97Q13.29 15.67 14.99 15.65Q16.70 15.62 17.05 15.55Q17.40 15.48 17.66 15.27Q17.92 15.06 18.20 14.50Q18.48 13.94 18.90 13.47Q19.32 13.01 19.79 12.65Q20.25 12.30 21.26 11.77Q22.26 11.23 21.40 15.81Q20.53 20.39 20.25 20.84Q19.97 21.28 18.15 22.24Q16.33 23.20 16.75 21.12Q17.17 19.04 17.12 18.69Q17.07 18.34 16.91 18.17Q16.75 18.01 16.42 17.92Q16.09 17.82 14.85 17.82Q13.61 17.82 12.87 17.96Q12.12 18.10 11.39 18.43Q10.67 18.76 10.18 19.20Q9.69 19.65 9.38 20.09Q9.08 20.53 8.63 20.93Q8.19 21.33 7.72 21.63Q7.25 21.94 6.39 22.31Q5.52 22.69 5.94 20.53Q6.36 18.38 6.53 17.89Q6.69 17.40 7.18 16.63Q7.67 15.86 8.19 15.37Q8.70 14.88 9.17 14.57Q9.64 14.27 9.59 14.20Q9.54 14.13 9.24 14.06Q8.94 13.99 8.61 13.80Q8.28 13.61 8.00 13.38Q7.72 13.15 7.53 12.87Q7.35 12.58 8.21 12.58Q9.08 12.58 9.90 12.42Q10.71 12.26 10.22 12.16Q9.73 12.07 9.43 11.93Q9.12 11.79 9.03 11.81Q8.94 11.84 8.91 11.74Q8.89 11.65 8.56 11.46Q8.24 11.28 7.84 10.90Q7.44 10.53 7.11 10.06Q6.79 9.59 6.67 9.29Q6.55 8.98 7.65 9.26Q8.75 9.54 9.90 9.59Q11.04 9.64 10.15 9.24Q9.26 8.84 8.61 8.26Q7.95 7.67 7.63 7.23Q7.30 6.79 7.02 6.25Q6.74 5.71 6.62 5.38Q6.51 5.06 6.53 4.94Z" fill="#F2E9D8"/><path d="M2.20 1.69Q2.25 0.89 2.97 1.83Q3.70 2.76 4.49 3.42Q5.29 4.07 5.92 4.45Q6.55 4.82 6.53 4.94Q6.51 5.06 6.62 5.38Q6.74 5.71 7.11 6.39Q7.49 7.07 7.72 7.37Q7.95 7.67 8.61 8.26Q9.26 8.84 8.47 8.73Q7.67 8.61 7.09 8.42Q6.51 8.24 5.62 7.74Q4.73 7.25 4.21 6.79Q3.70 6.32 3.23 5.62Q2.76 4.92 2.58 4.38Q2.39 3.84 2.27 3.16Q2.16 2.48 2.20 1.69Z M2.16 6.76Q2.11 6.27 2.25 6.34Q2.39 6.41 2.39 6.51Q2.39 6.60 2.67 6.86Q2.95 7.11 3.44 7.46Q3.93 7.81 4.59 8.17Q5.24 8.52 5.90 8.75Q6.55 8.98 6.67 9.29Q6.79 9.59 7.11 10.06Q7.44 10.53 7.84 10.90Q8.24 11.28 8.56 11.46Q8.89 11.65 8.91 11.74Q8.94 11.84 8.12 11.79Q7.30 11.74 6.83 11.63Q6.36 11.51 5.69 11.23Q5.01 10.95 4.63 10.69Q4.26 10.43 3.75 9.92Q3.23 9.40 2.93 8.91Q2.62 8.42 2.41 7.84Q2.20 7.25 2.16 6.76Z M5.06 12.09Q4.92 11.79 5.03 11.79Q5.15 11.79 5.62 12.02Q6.08 12.26 6.76 12.40Q7.44 12.54 7.39 12.58Q7.35 12.63 7.42 12.75Q7.49 12.87 7.88 13.24Q8.28 13.61 8.94 13.92Q9.59 14.22 8.75 14.22Q7.91 14.22 7.14 13.92Q6.36 13.61 5.78 13.01Q5.20 12.40 5.06 12.09Z" fill="#C29650"/></svg><span class="brand-name">Harpy AI</span></div><a class="back" href="/">Back to app</a></div>
<h1 id="auth-heading">Sign in</h1>
<p class="description">Sign in to access your Harpy AI workspace.</p>
<button id="google-btn" class="oauth-btn" type="button"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.8-5.5 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12S6.7 21.6 12 21.6c6.9 0 9.2-4.8 9.2-7.3 0-.5-.1-.9-.1-1.3H12z"/><path fill="#34A853" d="M3.5 7.3l3.2 2.3C7.6 7.8 9.6 6.4 12 6.4c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 8.3 2.4 5.1 4.5 3.5 7.3z"/><path fill="#FBBC05" d="M12 21.6c2.5 0 4.7-.8 6.3-2.3l-2.9-2.4c-.8.6-1.9 1-3.4 1-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5C4.8 19.3 8.1 21.6 12 21.6z"/><path fill="#4285F4" d="M21.2 14.3c.1-.4.1-.8.1-1.3h-9.3v3.9h5.5c-.3 1.3-1 2.4-2.1 3.1l2.9 2.4c1.7-1.6 2.9-3.9 2.9-8.1z"/></svg><span>Continue with Google</span></button>
<div class="divider"><span>or</span></div>
<div class="tabs" role="tablist"><button id="tab-login" class="tab" type="button" role="tab" aria-selected="true">Sign in</button><button id="tab-signup" class="tab" type="button" role="tab" aria-selected="false">Create account</button></div>
<form id="supabase-form">
<div id="name-field" class="field" hidden><label for="full-name">Full name</label><input id="full-name" type="text" name="name" placeholder="Your full name" autocomplete="name" /></div>
<div class="field"><label for="email">Email</label><input id="email" type="email" name="email" placeholder="you@example.com" required autocomplete="email" /></div>
<div class="field"><label for="password">Password</label><input id="password" type="password" name="password" placeholder="••••••••" required autocomplete="current-password" minlength="6" /></div>
<p id="auth-error" class="error" role="alert"></p><p id="auth-success" class="success" role="status"></p>
<button id="auth-submit" type="submit">Sign in</button>
</form>
</section></main>
<script>(function(){
var mode='login';
var heading=document.getElementById('auth-heading');
var tabLogin=document.getElementById('tab-login');
var tabSignup=document.getElementById('tab-signup');
var form=document.getElementById('supabase-form');
var nameField=document.getElementById('name-field');
var nameInput=document.getElementById('full-name');
var emailInput=document.getElementById('email');
var passwordInput=document.getElementById('password');
var submit=document.getElementById('auth-submit');
var googleBtn=document.getElementById('google-btn');
var errorEl=document.getElementById('auth-error');
var successEl=document.getElementById('auth-success');
function setMode(next){
  mode=next;
  tabLogin.setAttribute('aria-selected',String(next==='login'));
  tabSignup.setAttribute('aria-selected',String(next==='signup'));
  heading.textContent=next==='login'?'Sign in':'Create account';
  nameField.hidden=next==='login';
  nameInput.required=next==='signup';
  submit.textContent=next==='login'?'Sign in':'Create account';
  passwordInput.autocomplete=next==='login'?'current-password':'new-password';
  errorEl.textContent='';
  successEl.textContent='';
}
tabLogin.addEventListener('click',function(){setMode('login');});
tabSignup.addEventListener('click',function(){setMode('signup');});
googleBtn.addEventListener('click',function(){googleBtn.disabled=true;location.assign('/api/auth/supabase/oauth?provider=google');});
var pending=false;
form.addEventListener('submit',function(e){
  e.preventDefault();
  if(pending)return;
  errorEl.textContent='';successEl.textContent='';
  var name=nameInput.value.trim(),email=emailInput.value.trim(),password=passwordInput.value;
  if(mode==='signup'&&!name){errorEl.textContent='Please enter your full name.';return;}
  if(!email||!password){errorEl.textContent='Please enter both email and password.';return;}
  pending=true;submit.disabled=true;submit.textContent=mode==='login'?'Signing in…':'Creating account…';
  var payload=mode==='signup'?{name:name,email:email,password:password}:{email:email,password:password};
  fetch(mode==='login'?'/api/auth/supabase/login':'/api/auth/supabase/signup',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
  .then(function(r){return r.json().catch(function(){return{};}).then(function(d){return{ok:r.ok,d:d};});})
  .then(function(x){
    if(!x.ok||!x.d.ok){errorEl.textContent=x.d.error||'Authentication failed.';return;}
    if(mode==='signup'&&x.d.session===false){successEl.textContent=x.d.message||'Account created. Check your email to confirm, then sign in.';setMode('login');return;}
    location.replace('/');
  })
  .catch(function(){errorEl.textContent='Network error. Please try again.';})
  .finally(function(){pending=false;submit.disabled=false;submit.textContent=mode==='login'?'Sign in':'Create account';});
});
})();</script></body></html>`
          response.writeHead(200, {
            'cache-control': 'no-store',
            'content-type': 'text/html; charset=utf-8',
            'content-length': Buffer.byteLength(loginHtml),
          })
          response.end(loginHtml)
          return
        }
        if (url.pathname === '/api/auth/supabase/callback' && request.method === 'GET') {
          const callbackHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Signing in — Harpy AI</title>
<style>body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#121010;color:#F2E9D8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}.box{padding:24px 28px;border-radius:14px;background:#1A1614;border:1px solid rgba(212,176,106,0.2);text-align:center;max-width:360px}.err{color:#f25a5a;margin-top:10px;font-size:13px}a{color:#C8A25A;display:inline-block;margin-top:12px;font-size:13px}</style>
</head><body><div class="box"><p id="msg">Completing Google sign-in…</p><p id="err" class="err"></p><a id="back" href="/" hidden>Back to Sign in</a></div>
<script>(function(){
var h=location.hash.startsWith('#')?location.hash.slice(1):'';
history.replaceState(null,'',location.pathname);
var p=new URLSearchParams(h);
var err=p.get('error_description')||p.get('error');
var tok=p.get('access_token');
var msg=document.getElementById('msg');
var errEl=document.getElementById('err');
var back=document.getElementById('back');
function fail(t){msg.textContent='Google sign-in failed';errEl.textContent=t;back.hidden=false;}
if(err){fail(err);return;}
if(!tok){fail('No access token returned by Google.');return;}
fetch('/api/auth/supabase/oauth-session',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({access_token:tok})})
.then(function(r){return r.json().catch(function(){return{};}).then(function(d){return{ok:r.ok,d:d};});})
.then(function(x){if(!x.ok||!x.d.ok){fail(x.d.error||'Verification failed.');return;}location.replace('/');})
.catch(function(){fail('Network error completing sign-in.');});
})();</script></body></html>`
          response.writeHead(200, {
            'cache-control': 'no-store',
            'content-type': 'text/html; charset=utf-8',
            'content-length': Buffer.byteLength(callbackHtml),
          })
          response.end(callbackHtml)
          return
        }
      }
      if (url.pathname !== '/' || !url.searchParams.has('token')) {
        await next()
        return
      }
      auth.authorizeIndex(request, response, webCtx.webServer.protocol === 'https:')
    })
    if (supabase !== undefined) {
      const verifyAndMint = async (
        request: IncomingMessage,
        accessToken: string,
      ): Promise<
        | { ok: true; user: { id: unknown; email: unknown; name?: string | undefined; avatar?: string | undefined }; cookies: string[] }
        | { ok: false; error: string }
      > => {
        const userResp = await fetch(`${supabase.url}/auth/v1/user`, {
          headers: {
            apikey: supabase.secretKey ?? supabase.publishableKey,
            authorization: `Bearer ${accessToken}`,
          },
        })
        if (!userResp.ok) return { ok: false, error: 'Supabase session verification failed.' }
        const user = await userResp.json() as Record<string, unknown>
        const meta = (typeof user.user_metadata === 'object' && user.user_metadata !== null
          ? user.user_metadata : {}) as Record<string, unknown>
        const name = typeof meta.full_name === 'string' && meta.full_name.trim() ? meta.full_name.trim()
          : typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim()
            : typeof user.email === 'string' ? user.email.split('@')[0] : undefined
        const avatar = typeof meta.avatar_url === 'string' && meta.avatar_url.trim() ? meta.avatar_url.trim()
          : typeof meta.picture === 'string' && meta.picture.trim() ? meta.picture.trim() : undefined
        const cookies = auth.mintBrowserCookieHeader(request, webCtx.webServer.protocol === 'https:')
        if (cookies === undefined) return { ok: false, error: 'Invalid request host.' }
        const userId = typeof user.id === 'string' ? user.id : undefined
        const emailStr = typeof user.email === 'string' ? user.email : undefined
        const username = emailStr ? emailStr.split('@')[0] : undefined
        const profileData: UserProfileData = { id: userId, email: emailStr, name, username, avatar }
        void syncProfileToSupabase(supabase, profileData)
        const profileCookie = encodeProfileCookie(
          profileData,
          config.cookieMaxAgeDays * 86_400,
          webCtx.webServer.protocol === 'https:',
        )
        return { ok: true, user: { id: user.id, email: user.email, name, avatar }, cookies: [...cookies, profileCookie] }
      }

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/login', auth: 'anonymous',
        async handler(request, response) {
          if (request.method !== 'POST') { writeJson(response, 405, { error: 'Method not allowed' }); return }
          const body = await readJsonBody(request as IncomingMessage)
          const email = typeof body?.email === 'string' ? body.email.trim() : ''
          const password = typeof body?.password === 'string' ? body.password : ''
          if (!email || !password) { writeJson(response, 400, { error: 'Email and password are required.' }); return }
          try {
            const resp = await fetch(`${supabase.url}/auth/v1/token?grant_type=password`, {
              method: 'POST',
              headers: { apikey: supabase.publishableKey, 'content-type': 'application/json' },
              body: JSON.stringify({ email, password }),
            })
            const data = await resp.json().catch(() => undefined) as Record<string, unknown> | undefined
            if (!resp.ok || typeof data?.access_token !== 'string') {
              writeJson(response, 401, { error: supabaseErrorMessage(data, 'Invalid email or password.') })
              return
            }
            const verified = await verifyAndMint(request, data.access_token)
            if (!verified.ok) { writeJson(response, 401, { error: verified.error }); return }
            writeJson(response, 200, { ok: true, user: verified.user }, verified.cookies)
          } catch (_err) {
            writeJson(response, 502, { error: 'Unable to reach Supabase authentication service.' })
          }
        },
      }), 'host-authentication-token: supabase login')

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/signup', auth: 'anonymous',
        async handler(request, response) {
          if (request.method !== 'POST') { writeJson(response, 405, { error: 'Method not allowed' }); return }
          const body = await readJsonBody(request as IncomingMessage)
          const name = typeof body?.name === 'string' ? body.name.trim() : ''
          const email = typeof body?.email === 'string' ? body.email.trim() : ''
          const password = typeof body?.password === 'string' ? body.password : ''
          if (!email || password.length < 6) {
            writeJson(response, 400, { error: 'Valid email and password (at least 6 characters) are required.' })
            return
          }
          try {
            if (supabase.secretKey) {
              const adminResp = await fetch(`${supabase.url}/auth/v1/admin/users`, {
                method: 'POST',
                headers: {
                  apikey: supabase.secretKey,
                  authorization: `Bearer ${supabase.secretKey}`,
                  'content-type': 'application/json',
                },
                body: JSON.stringify({
                  email,
                  password,
                  email_confirm: true,
                  user_metadata: name ? { full_name: name, name } : {},
                }),
              })
              const adminData = await adminResp.json().catch(() => undefined) as Record<string, unknown> | undefined
              if (!adminResp.ok) {
                writeJson(response, 400, { error: supabaseErrorMessage(adminData, 'Unable to create account.') })
                return
              }
              const loginResp = await fetch(`${supabase.url}/auth/v1/token?grant_type=password`, {
                method: 'POST',
                headers: { apikey: supabase.publishableKey, 'content-type': 'application/json' },
                body: JSON.stringify({ email, password }),
              })
              const loginData = await loginResp.json().catch(() => undefined) as Record<string, unknown> | undefined
              if (loginResp.ok && typeof loginData?.access_token === 'string') {
                const verified = await verifyAndMint(request, loginData.access_token)
                if (!verified.ok) { writeJson(response, 401, { error: verified.error }); return }
                writeJson(response, 200, { ok: true, session: true, user: verified.user }, verified.cookies)
                return
              }
            }

            const resp = await fetch(`${supabase.url}/auth/v1/signup`, {
              method: 'POST',
              headers: { apikey: supabase.publishableKey, 'content-type': 'application/json' },
              body: JSON.stringify({
                email,
                password,
                ...(name ? { data: { full_name: name, name } } : {}),
              }),
            })
            const data = await resp.json().catch(() => undefined) as Record<string, unknown> | undefined
            if (!resp.ok) {
              writeJson(response, 400, { error: supabaseErrorMessage(data, 'Unable to create account.') })
              return
            }
            if (typeof data?.access_token === 'string') {
              const verified = await verifyAndMint(request, data.access_token)
              if (!verified.ok) { writeJson(response, 401, { error: verified.error }); return }
              writeJson(response, 200, { ok: true, session: true, user: verified.user }, verified.cookies)
              return
            }
            writeJson(response, 200, {
              ok: true,
              session: false,
              message: 'Account created. Please check your email to confirm, then sign in.',
            })
          } catch (_err) {
            writeJson(response, 502, { error: 'Unable to reach Supabase authentication service.' })
          }
        },
      }), 'host-authentication-token: supabase signup')

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/oauth', auth: 'anonymous',
        handler(request, response) {
          const host = request.headers.host ?? '127.0.0.1:3080'
          const proto = webCtx.webServer.protocol === 'https:' ? 'https' : 'http'
          const redirectTo = `${proto}://${host}/api/auth/supabase/callback`
          const reqUrl = new URL(request.url ?? '/', 'http://dsh.invalid')
          const provider = reqUrl.searchParams.get('provider') ?? 'google'
          const target = `${supabase.url}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(redirectTo)}`
          response.writeHead(302, { 'cache-control': 'no-store', location: target })
          response.end()
        },
      }), 'host-authentication-token: supabase oauth')

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/oauth-session', auth: 'anonymous',
        async handler(request, response) {
          if (request.method !== 'POST') { writeJson(response, 405, { error: 'Method not allowed' }); return }
          const body = await readJsonBody(request as IncomingMessage)
          const accessToken = typeof body?.access_token === 'string' ? body.access_token.trim() : ''
          if (!accessToken) { writeJson(response, 400, { error: 'Missing Supabase access token.' }); return }
          try {
            const verified = await verifyAndMint(request, accessToken)
            if (!verified.ok) { writeJson(response, 401, { error: verified.error }); return }
            writeJson(response, 200, { ok: true, user: verified.user }, verified.cookies)
          } catch (_err) {
            writeJson(response, 502, { error: 'Unable to verify Google session with Supabase.' })
          }
        },
      }), 'host-authentication-token: supabase oauth session')

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/session', auth: 'anonymous',
        handler(request, response) {
          const secure = webCtx.webServer.protocol === 'https:'
          const rawCookie = typeof request.headers.cookie === 'string' ? request.headers.cookie : undefined
          const profile = auth.isAuthenticated(request, secure) ? readProfileCookie(rawCookie) : undefined
          writeJson(response, 200, { authenticated: profile !== undefined, ...profile ?? {} })
        },
      }), 'host-authentication-token: supabase session')

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/profile', auth: 'anonymous',
        async handler(request, response) {
          const secure = webCtx.webServer.protocol === 'https:'
          if (!auth.isAuthenticated(request, secure)) { writeJson(response, 401, { error: 'Unauthorized' }); return }
          if (request.method !== 'POST') { writeJson(response, 405, { error: 'Method not allowed' }); return }
          const body = await readJsonBody(request as IncomingMessage)
          if (!body) { writeJson(response, 400, { error: 'Invalid profile payload' }); return }
          const rawCookie = typeof request.headers.cookie === 'string' ? request.headers.cookie : undefined
          const existing = readProfileCookie(rawCookie) ?? {}
          const updated: UserProfileData = {
            ...existing,
            ...typeof body.name === 'string' ? { name: body.name.trim().slice(0, 64) } : {},
            ...typeof body.username === 'string' ? { username: body.username.trim().replace(/^@+/, '').slice(0, 40) } : {},
            ...typeof body.about === 'string' ? { about: body.about.trim().slice(0, 200) } : {},
            ...typeof body.avatar === 'string' ? { avatar: body.avatar.slice(0, 3200) } : {},
          }
          const cookie = encodeProfileCookie(updated, config.cookieMaxAgeDays * 86_400, secure)
          void syncProfileToSupabase(supabase, updated)
          writeJson(response, 200, { ok: true, profile: updated }, [cookie])
        },
      }), 'host-authentication-token: supabase profile')

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/activity', auth: 'anonymous',
        handler(request, response) {
          const secure = webCtx.webServer.protocol === 'https:'
          if (!auth.isAuthenticated(request, secure)) { writeJson(response, 401, { error: 'Unauthorized' }); return }
          const rawCookie = typeof request.headers.cookie === 'string' ? request.headers.cookie : undefined
          const profile = readProfileCookie(rawCookie)
          const days = collectTokenActivity()
          void syncActivityToSupabase(supabase, profile?.id, days)
          writeJson(response, 200, { days })
        },
      }), 'host-authentication-token: supabase activity')

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact', path: '/api/auth/supabase/logout', auth: 'anonymous',
        handler(_request, response) {
          const secure = webCtx.webServer.protocol === 'https:'
          writeJson(response, 200, { ok: true }, [encodeProfileCookie(undefined, 0, secure)])
        },
      }), 'host-authentication-token: supabase logout')
    }
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact', path: CONNECT_PATH, auth: 'anonymous',
      handler(request, response) {
        const facts: ConnectionTrustRequest = request
        if (facts.socket?.destroyed || response.destroyed || facts.signal?.aborted) return
        if (!active) {
          response.writeHead(401)
          response.end('unauthorized')
          return
        }
        auth.authorizeConnect(request, response, webCtx.webServer.protocol === 'https:', (interactions) => {
          const apiPeer = webCtx.connection.createPeer({ principal: { kind: 'owner' }, interactions })
          apiPeers.set(apiPeer.id, apiPeer)
          apiPeer.ctx.effect(() => () => { apiPeers.delete(apiPeer.id) }, 'authentication-token: API credential')
          return apiPeer.id
        })
      },
    }), 'host-authentication-token: API connect')
    webCtx.on('webserver/upgrade', async (request, socket, _head, admittedPeer, next) => {
      if (admittedPeer === undefined) { await next(); return }
      if (new URL(request.url ?? '/', 'http://dsh.invalid').pathname !== '/api/remote.mux') {
        await next()
        return
      }
      if (apiPeers.get(admittedPeer.id) !== admittedPeer) {
        if (auth.authenticateApi(request, webCtx.webServer.protocol === 'https:') === admittedPeer.id) {
          socket.destroy()
          return
        }
        await next()
        return
      }
      if (!active || admittedPeer.signal.aborted) { socket.destroy(); return }
      if (sockets.has(admittedPeer)) {
        socket.end([
          'HTTP/1.1 409 Conflict',
          'Connection: close',
          'Content-Type: text/plain; charset=utf-8',
          'Content-Length: 8',
          '',
          'conflict',
        ].join('\r\n'))
        return
      }
      const closed = Promise.withResolvers<undefined>()
      let released: Promise<void> | undefined
      const release = (): Promise<void> => {
        if (released !== undefined) return released
        // Revocation precedes asynchronous Peer and stream cleanup.
        apiPeers.delete(admittedPeer.id)
        socket.destroy()
        released = Promise.all([
          closed.promise,
          admittedPeer.dispose().catch((error: unknown) => {
            console.error('[host-authentication-token] Peer release failed:', error)
          }),
        ]).then(() => {
          sockets.delete(admittedPeer)
          void disposeSocket()
        })
        return released
      }
      const failed = (): void => { void release() }
      const finish = (): void => {
        socket.removeListener('error', failed)
        socket.removeListener('close', finish)
        closed.resolve(undefined)
        void release()
      }
      sockets.set(admittedPeer, release)
      const disposeSocket = webCtx.effect(() => release, 'host-authentication-token: owned API socket')
      admittedPeer.ctx.effect(() => {
        socket.on('error', failed)
        socket.once('close', finish)
        return async () => {
          apiPeers.delete(admittedPeer.id)
          socket.destroy()
          // Await only the transport: release itself awaits this Peer disposer.
          await closed.promise
        }
      }, 'host-authentication-token: API socket')
      if (socket.closed) finish()
      if (socket.destroyed) { await release(); return }
      try {
        await next()
      } catch (error) {
        await release()
        throw error
      }
    })
  })
  ctx.on('webserver/entry-url', (baseUrl, entries) => {
    entries.push({ label: 'dsh web', url: auth.authenticatedUrl(baseUrl), open: true })
  })
}
