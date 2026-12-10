/** Sidebar account launcher and User Profile modal. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import {
  Menu, IconEllipsisOutlineMedium, IconSettingsOutlineRegular, IconUserOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountSectionInjected } from './AccountSection.tsx'
import { LogoutIcon } from './LogoutIcon.tsx'
import type {} from './account-ui.ts'
import css from './AccountMenu.module.css'

/** Account launcher composed by the settings shell. */
export type AccountMenuProps = PropsRuntime<'settings.launcher'> & PropsLocale<'settings.account'> & InjectFace<AccountSectionInjected>

interface UserProfileState {
  authenticated: boolean
  email?: string
  name?: string
  username?: string
  about?: string
  avatar?: string
}

type ActivityMode = 'daily' | 'weekly' | 'cumulative'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

function resizeAvatarDataUrl(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onerror = () => { resolve(undefined) }
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => { resolve(undefined) }
      img.onload = () => {
        const size = 72
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) { resolve(undefined); return }
        const min = Math.min(img.width, img.height)
        const sx = (img.width - min) / 2
        const sy = (img.height - min) / 2
        ctx.drawImage(img, sx, sy, min, min, 0, 0, size, size)
        resolve(canvas.toDataURL('image/jpeg', 0.78))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

function TokenActivityHeatmap({ days }: { days: Record<string, number> }) {
  const [mode, setMode] = useState<ActivityMode>('daily')
  const cells = useMemo(() => {
    const year = new Date().getFullYear()
    const jan1 = new Date(year, 0, 1)
    const start = new Date(jan1)
    start.setDate(jan1.getDate() - jan1.getDay())
    const dec31 = new Date(year, 11, 31)
    const end = new Date(dec31)
    end.setDate(dec31.getDate() + (6 - dec31.getDay()))
    const totalDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1
    const totalWeeks = Math.ceil(totalDays / 7)

    const rawValues: { date: string; month: number; inYear: boolean; val: number }[] = []
    let running = 0
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const inYear = d.getFullYear() === year
      const count = inYear ? (days[iso] ?? 0) : 0
      running += count
      rawValues.push({ date: iso, month: d.getMonth(), inYear, val: mode === 'cumulative' ? running : count })
    }

    if (mode === 'weekly') {
      for (let w = 0; w < totalWeeks; w++) {
        let sum = 0
        for (let r = 0; r < 7; r++) {
          const item = rawValues[w * 7 + r]
          if (item) sum += item.val
        }
        for (let r = 0; r < 7; r++) {
          const item = rawValues[w * 7 + r]
          if (item) item.val = sum
        }
      }
    }

    const maxVal = Math.max(1, ...rawValues.map(v => v.val))
    const columns: { monthLabel?: string; items: { date: string; inYear: boolean; val: number; level: number }[] }[] = []
    let lastMonth = -1
    for (let w = 0; w < totalWeeks; w++) {
      const colItems: { date: string; inYear: boolean; val: number; level: number }[] = []
      let monthLabel: string | undefined
      for (let r = 0; r < 7; r++) {
        const entry = rawValues[w * 7 + r]
        if (!entry) continue
        if (entry.inYear && entry.month !== lastMonth && (r === 0 || (w === 0 && r === jan1.getDay()))) {
          monthLabel = MONTHS[entry.month]
          lastMonth = entry.month
        }
        const ratio = entry.val <= 0 ? 0 : entry.val / maxVal
        const level = !entry.inYear || entry.val <= 0 ? 0 : ratio > 0.75 ? 4 : ratio > 0.45 ? 3 : ratio > 0.2 ? 2 : 1
        colItems.push({ date: entry.date, inYear: entry.inYear, val: entry.val, level })
      }
      columns.push({ ...monthLabel ? { monthLabel } : {}, items: colItems })
    }
    return columns
  }, [days, mode])

  const levelColor = (level: number, inYear: boolean): string => {
    if (!inYear) return 'transparent'
    switch (level) {
      case 1: return '#4A3A1E'
      case 2: return '#7A5E2B'
      case 3: return '#B58D42'
      case 4: return '#E2BC70'
      default: return '#25201D'
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 6, borderTop: '1px solid rgba(212, 176, 106, 0.14)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: '#F2E9D8' }}>Token activity</span>
        <div style={{ display: 'flex', gap: 10, fontSize: 12 }}>
          {(['daily', 'weekly', 'cumulative'] as const).map(tab => (
            <button
              key={tab}
              type="button"
              onClick={() => { setMode(tab) }}
              style={{
                background: 'transparent', border: 0, padding: 0, cursor: 'pointer',
                color: mode === tab ? '#F2E9D8' : '#756858',
                fontWeight: mode === tab ? 600 : 400,
                textTransform: 'capitalize',
              }}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))`, gap: 2 }}>
        {cells.map((col, idx) => (
          <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {col.items.map(cell => (
              <div
                key={cell.date}
                title={cell.inYear ? `${cell.date}: ${cell.val} tokens` : undefined}
                style={{
                  width: '100%', aspectRatio: '1 / 1', borderRadius: 2,
                  backgroundColor: levelColor(cell.level, cell.inYear),
                }}
              />
            ))}
            <span style={{ fontSize: 9, color: '#756858', height: 12, lineHeight: '12px', whiteSpace: 'nowrap', overflow: 'visible' }}>
              {col.monthLabel ?? ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function DownloadIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

function AppleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  )
}

function WindowsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3 5.5L10.5 4.4V11.5H3V5.5ZM11.5 4.2L21 2.8V11.5H11.5V4.2ZM3 12.5H10.5V19.6L3 18.5V12.5ZM11.5 12.5H21V21.2L11.5 19.8V12.5Z" />
    </svg>
  )
}

function PhoneIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="2" width="12" height="20" rx="2.5" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  )
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * Render the sidebar account menu and User Profile modal.
 * @param props - sidebar geometry, settings navigation and account operations.
 * @returns account menu launcher.
 */
export function AccountMenu({
  wide, settingsShortcut, openSettings, t,
}: AccountMenuProps) {
  const [profile, setProfile] = useState<UserProfileState>({ authenticated: false })
  const [imgError, setImgError] = useState(false)
  const [open, setOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [downloadingPlatform, setDownloadingPlatform] = useState<'mac' | 'win' | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [mobileHint, setMobileHint] = useState<string | null>(null)

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
    const onBeforeInstall = (e: Event): void => {
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    return () => { window.removeEventListener('beforeinstallprompt', onBeforeInstall) }
  }, [])
  const [draftName, setDraftName] = useState('')
  const [draftUsername, setDraftUsername] = useState('')
  const [draftAbout, setDraftAbout] = useState('')
  const [draftAvatar, setDraftAvatar] = useState<string | undefined>(undefined)
  const [activityDays, setActivityDays] = useState<Record<string, number>>({})
  const [saving, setSaving] = useState(false)
  const [saveNote, setSaveNote] = useState('')
  const [busy, setBusy] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    void fetch('./api/auth/supabase/session', { credentials: 'same-origin', cache: 'no-store' })
      .then(async res => res.ok ? await res.json() as UserProfileState : undefined)
      .then((data) => {
        if (!active || data === undefined) return
        setImgError(false)
        setProfile({
          authenticated: Boolean(data.authenticated),
          ...typeof data.email === 'string' && data.email ? { email: data.email } : {},
          ...typeof data.name === 'string' && data.name ? { name: data.name } : {},
          ...typeof data.username === 'string' && data.username ? { username: data.username } : {},
          ...typeof data.about === 'string' && data.about ? { about: data.about } : {},
          ...typeof data.avatar === 'string' && data.avatar ? { avatar: data.avatar } : {},
        })
      })
      .catch(() => {})
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!profileOpen) return
    setDraftName(profile.name ?? '')
    setDraftUsername(profile.username ?? '')
    setDraftAbout(profile.about ?? '')
    setDraftAvatar(profile.avatar)
    setSaveNote('')
    void fetch('/api/auth/supabase/activity', { credentials: 'same-origin', cache: 'no-store' })
      .then(async res => res.ok ? await res.json() as { days?: Record<string, number> } : undefined)
      .then((data) => { if (data?.days) setActivityDays(data.days) })
      .catch(() => {})
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setProfileOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [profileOpen, profile.name, profile.username, profile.about, profile.avatar])

  const signedIn = profile.authenticated
  const label = profile.name ?? profile.email ?? t('signedIn')
  const showAvatar = signedIn && profile.avatar !== undefined && !imgError

  const handleSignOut = (): void => {
    setBusy(true)
    setOpen(false)
    void fetch('./api/auth/supabase/logout', { method: 'POST', credentials: 'same-origin' })
      .finally(() => { location.replace('./') })
  }

  const handleSignIn = (): void => {
    setOpen(false)
    location.assign('./login')
  }

  const handlePhotoChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    void resizeAvatarDataUrl(file).then((url) => {
      if (url) {
        setDraftAvatar(url)
        setImgError(false)
      }
    })
  }

  const handleSaveProfile = (): void => {
    setSaving(true)
    setSaveNote('')
    void fetch('./api/auth/supabase/profile', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: draftName,
        username: draftUsername,
        about: draftAbout,
        ...draftAvatar === undefined ? {} : { avatar: draftAvatar },
      }),
    })
      .then(async res => res.ok ? await res.json() as { ok?: boolean; profile?: UserProfileState } : undefined)
      .then((data) => {
        if (!data?.ok || !data.profile) {
          setSaveNote('Could not save profile.')
          return
        }
        setImgError(false)
        setProfile(prev => ({ ...prev, ...data.profile }))
        setSaveNote('Profile updated.')
      })
      .catch(() => { setSaveNote('Could not save profile.') })
      .finally(() => { setSaving(false) })
  }

  return <div className={css.root} data-inset={signedIn && wide}>
    <Menu open={open} side="top" portal autoFocus className={css.anchor} listClassName={signedIn ? undefined : css.signedOutMenu}
      anchor={<button ref={trigger} type="button" className={css.trigger} data-collapsed={!wide} data-signed-out={!signedIn} aria-label={t('menu')}
        aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(value => !value) }}>
        {showAvatar
          ? <span className={css.avatar}><img src={profile.avatar} alt="" referrerPolicy="no-referrer" style={{ width: 20, height: 20, borderRadius: '50%', objectFit: 'cover', display: 'block' }} onError={() => { setImgError(true) }} /></span>
          : signedIn
            ? <IconUserOutlineRegular size={14} />
            : <IconEllipsisOutlineMedium size={14} />}
        {wide && <span className={css.label}>{signedIn ? label : t('more')}</span>}
      </button>}
      items={[
        ...(signedIn ? [{ id: 'profile', label: 'Profile', icon: <IconUserOutlineRegular size={14} /> }] : []),
        { id: 'settings', label: t('settings'), icon: <IconSettingsOutlineRegular size={14} />,
          ...(settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }) },
        { id: 'download-app', label: 'Download App', icon: <DownloadIcon /> },
        ...(signedIn ? [{ id: 'signout', label: t('signOut'), icon: <LogoutIcon />, disabled: busy }]
          : [{ id: 'signin', label: t('signIn'), icon: <IconUserOutlineRegular size={14} /> }]),
      ]}
      onClose={() => { setOpen(false) }}
      onSelect={(id) => {
        if (id === 'profile') { setOpen(false); setProfileOpen(true) }
        else if (id === 'settings') { setOpen(false); trigger.current?.focus(); openSettings() }
        else if (id === 'download-app') { setOpen(false); setDownloadOpen(true) }
        else if (id === 'signin') handleSignIn()
        else handleSignOut()
      }} />
    {profileOpen && signedIn && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="User profile"
        onClick={() => { setProfileOpen(false) }}
        style={{
          position: 'fixed', inset: 0, zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0, 0, 0, 0.58)', backdropFilter: 'blur(4px)', padding: 16,
        }}
      >
        <div
          onClick={(e) => { e.stopPropagation() }}
          style={{
            width: '100%', maxWidth: 540, maxHeight: '90vh', overflowY: 'auto',
            padding: 24, borderRadius: 16,
            background: '#1A1614', border: '1px solid rgba(212, 176, 106, 0.22)',
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)', color: '#F2E9D8',
            display: 'flex', flexDirection: 'column', gap: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>User Profile</span>
            <button
              type="button"
              onClick={() => { setProfileOpen(false) }}
              aria-label="Close"
              style={{
                background: 'transparent', border: 0, color: '#948673',
                cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: '2px 6px',
              }}
            >
              ×
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {draftAvatar && !imgError
              ? <img src={draftAvatar} alt="" referrerPolicy="no-referrer" style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover', border: '1px solid rgba(212, 176, 106, 0.35)' }} />
              : (
                <div style={{
                  width: 56, height: 56, borderRadius: '50%', display: 'flex',
                  alignItems: 'center', justifyContent: 'center',
                  background: '#2A231E', border: '1px solid rgba(212, 176, 106, 0.3)',
                  fontSize: 22, fontWeight: 600, color: '#C8A25A',
                }}>
                  {((draftName || label)[0] ?? 'U').toUpperCase()}
                </div>
              )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: 1 }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: '#F2E9D8' }}>
                {draftName || 'Harpy AI User'}
              </span>
              {profile.email && (
                <span style={{ fontSize: 12, color: '#BCAE99', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {profile.email}
                </span>
              )}
              <div>
                <input ref={fileInput} type="file" accept="image/*" onChange={handlePhotoChange} style={{ display: 'none' }} />
                <button
                  type="button"
                  onClick={() => { fileInput.current?.click() }}
                  style={{
                    marginTop: 2, padding: '4px 10px', borderRadius: 6, fontSize: 12,
                    background: '#25201D', color: '#D4B06A',
                    border: '1px solid rgba(212, 176, 106, 0.25)', cursor: 'pointer',
                  }}
                >
                  Change photo
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#BCAE99' }}>
              Name
              <input
                type="text"
                value={draftName}
                onChange={(e) => { setDraftName(e.target.value) }}
                placeholder="Your name"
                style={{
                  padding: '8px 10px', borderRadius: 8, fontSize: 13, color: '#F2E9D8',
                  background: '#121010', border: '1px solid rgba(212, 176, 106, 0.18)', outline: 'none',
                }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#BCAE99' }}>
              Username
              <input
                type="text"
                value={draftUsername}
                onChange={(e) => { setDraftUsername(e.target.value) }}
                placeholder="username"
                style={{
                  padding: '8px 10px', borderRadius: 8, fontSize: 13, color: '#F2E9D8',
                  background: '#121010', border: '1px solid rgba(212, 176, 106, 0.18)', outline: 'none',
                }}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#BCAE99' }}>
            About
            <textarea
              rows={2}
              value={draftAbout}
              onChange={(e) => { setDraftAbout(e.target.value) }}
              placeholder="Tell Harpy AI a bit about yourself…"
              style={{
                padding: '8px 10px', borderRadius: 8, fontSize: 13, color: '#F2E9D8', resize: 'vertical',
                background: '#121010', border: '1px solid rgba(212, 176, 106, 0.18)', outline: 'none', fontFamily: 'inherit',
              }}
            />
          </label>

          <TokenActivityHeatmap days={activityDays} />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 4 }}>
            <span style={{ fontSize: 12, color: '#D4B06A' }}>{saveNote}</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={() => { setProfileOpen(false); handleSignOut() }}
                disabled={busy}
                style={{
                  padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 500,
                  background: '#2A231E', color: '#F2E9D8', border: '1px solid rgba(212, 176, 106, 0.2)',
                  cursor: 'pointer',
                }}
              >
                {t('signOut')}
              </button>
              <button
                type="button"
                onClick={handleSaveProfile}
                disabled={saving}
                style={{
                  padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600,
                  background: '#C8A25A', color: '#121010', border: 0, cursor: 'pointer',
                }}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
    {downloadOpen && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Download Harpy AI Desktop"
        onClick={() => { setDownloadOpen(false) }}
        style={{
          position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0, 0, 0, 0.65)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}
      >
        <div
          onClick={(e) => { e.stopPropagation() }}
          style={{
            width: '100%', maxWidth: 440, borderRadius: 16,
            background: '#1E1A17', border: '1px solid rgba(212, 176, 106, 0.2)',
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)', padding: 24,
            display: 'flex', flexDirection: 'column', gap: 16, color: '#F2E9D8',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 600 }}>Download Harpy AI Desktop</div>
              <div style={{ fontSize: 12, color: '#A39582', marginTop: 2 }}>
                Install Harpy AI as a standalone app on your computer.
              </div>
            </div>
            <button
              type="button"
              onClick={() => { setDownloadOpen(false) }}
              aria-label="Close"
              style={{ background: 'transparent', border: 0, color: '#A39582', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}
            >
              ×
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <button
              type="button"
              disabled={downloadingPlatform !== null}
              onClick={() => {
                setDownloadingPlatform('mac')
                setDownloadError(null)
                void fetch('/api/vcs/desktop/download?platform=mac', { credentials: 'include' })
                  .then(async (res) => {
                    if (!res.ok) throw new Error(`Download failed (${res.status})`)
                    const blob = await res.blob()
                    if (blob.size < 100) throw new Error('Installer package was empty.')
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = 'Harpy-AI-macOS.dmg'
                    document.body.appendChild(a)
                    a.click()
                    a.remove()
                    URL.revokeObjectURL(url)
                    setDownloadOpen(false)
                  })
                  .catch((err) => {
                    setDownloadError(err instanceof Error ? err.message : String(err))
                  })
                  .finally(() => { setDownloadingPlatform(null) })
              }}
              style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                padding: '18px 14px', borderRadius: 12, cursor: 'pointer',
                background: 'rgba(200, 162, 90, 0.12)', border: '1px solid rgba(200, 162, 90, 0.35)',
                color: '#F2E9D8', textAlign: 'center',
              }}
            >
              <AppleIcon />
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {downloadingPlatform === 'mac' ? 'Preparing…' : 'Download for Mac'}
              </div>
              <div style={{ fontSize: 11, color: '#C8A25A' }}>macOS · .dmg</div>
            </button>

            <button
              type="button"
              disabled={downloadingPlatform !== null}
              onClick={() => {
                setDownloadingPlatform('win')
                setDownloadError(null)
                void fetch('/api/vcs/desktop/download?platform=win', { credentials: 'include' })
                  .then(async (res) => {
                    if (!res.ok) throw new Error(`Download failed (${res.status})`)
                    const blob = await res.blob()
                    if (blob.size < 100) throw new Error('Installer package was empty.')
                    const disp = res.headers.get('content-disposition') ?? ''
                    const match = /filename="([^"]+)"/.exec(disp)
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = match?.[1] ?? 'Harpy-AI-Windows.zip'
                    document.body.appendChild(a)
                    a.click()
                    a.remove()
                    URL.revokeObjectURL(url)
                    setDownloadOpen(false)
                  })
                  .catch((err) => {
                    setDownloadError(err instanceof Error ? err.message : String(err))
                  })
                  .finally(() => { setDownloadingPlatform(null) })
              }}
              style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                padding: '18px 14px', borderRadius: 12, cursor: 'pointer',
                background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.14)',
                color: '#F2E9D8', textAlign: 'center',
              }}
            >
              <WindowsIcon />
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {downloadingPlatform === 'win' ? 'Preparing…' : 'Download for Windows'}
              </div>
              <div style={{ fontSize: 11, color: '#A39582' }}>Windows · .exe / .zip</div>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setDownloadError(null)
              if (installPrompt) {
                void installPrompt.prompt().then(async () => {
                  const choice = await installPrompt.userChoice
                  if (choice.outcome === 'accepted') setDownloadOpen(false)
                  setInstallPrompt(null)
                }).catch(() => {})
                return
              }
              const ua = navigator.userAgent.toLowerCase()
              const isIos = /iphone|ipad|ipod/.test(ua)
              setMobileHint(
                isIos
                  ? 'iPhone / iPad: Tap the Share icon (↑) in Safari, then choose "Add to Home Screen".'
                  : 'Android / Mobile: Open your browser menu (⋮) and tap "Install app" or "Add to Home screen".',
              )
            }}
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
              padding: '13px 16px', borderRadius: 12, cursor: 'pointer', width: '100%',
              background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.14)',
              color: '#F2E9D8', textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <PhoneIcon />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>Install on Phone</div>
                <div style={{ fontSize: 11, color: '#A39582' }}>Android &amp; iOS · Standalone App</div>
              </div>
            </div>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: '#C8A25A' }}>
              {installPrompt ? 'Install now' : 'How to install'}
            </span>
          </button>
          {mobileHint && (
            <div style={{ fontSize: 12, color: '#F2E9D8', background: 'rgba(200, 162, 90, 0.12)', border: '1px solid rgba(200, 162, 90, 0.3)', padding: '9px 11px', borderRadius: 8, lineHeight: 1.45 }}>
              {mobileHint}
            </div>
          )}
          <div style={{ fontSize: 11, color: '#8C7F6E', lineHeight: 1.4 }}>
            macOS: Drag <strong style={{ color: '#D4B06A' }}>Harpy AI.app</strong> to Applications. If Gatekeeper blocks first launch, open <strong style={{ color: '#D4B06A' }}>System Settings → Privacy &amp; Security → Open Anyway</strong>.
          </div>
          {downloadError && (
            <div style={{ fontSize: 12, color: '#fca5a5', background: 'rgba(239,68,68,0.1)', padding: '8px 10px', borderRadius: 8 }}>
              {downloadError}
            </div>
          )}
        </div>
      </div>
    )}
  </div>
}
