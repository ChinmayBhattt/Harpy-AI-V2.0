/** Sidebar account launcher and User Profile modal. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import {
  Menu, IconEllipsisOutlineMedium, IconPaperPlaneOutlineRegular, IconSettingsOutlineRegular, IconUserOutlineRegular,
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

/**
 * Render the sidebar account menu and User Profile modal.
 * @param props - sidebar geometry, settings navigation and account operations.
 * @returns account menu launcher.
 */
export function AccountMenu({
  wide, settingsShortcut, openSettings, contactUs, t,
}: AccountMenuProps) {
  const [profile, setProfile] = useState<UserProfileState>({ authenticated: false })
  const [imgError, setImgError] = useState(false)
  const [open, setOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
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
    void fetch('./api/auth/supabase/activity', { credentials: 'same-origin', cache: 'no-store' })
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
        { id: 'contact', label: t('contactUs'), icon: <IconPaperPlaneOutlineRegular size={14} /> },
        ...(signedIn ? [{ id: 'signout', label: t('signOut'), icon: <LogoutIcon />, disabled: busy }]
          : [{ id: 'signin', label: t('signIn'), icon: <IconUserOutlineRegular size={14} /> }]),
      ]}
      onClose={() => { setOpen(false) }}
      onSelect={(id) => {
        if (id === 'profile') { setOpen(false); setProfileOpen(true) }
        else if (id === 'settings') { setOpen(false); trigger.current?.focus(); openSettings() }
        else if (id === 'contact') { setOpen(false); contactUs() }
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
  </div>
}
