/** Sidebar account launcher backed by Supabase Auth. */
import { useEffect, useRef, useState } from 'react'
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

/**
 * Render the sidebar account menu backed by Supabase session state.
 * @param props - sidebar geometry, settings navigation and account operations.
 * @returns account menu launcher.
 */
export function AccountMenu({
  wide, settingsShortcut, openSettings, contactUs, t,
}: AccountMenuProps) {
  const [supabaseSession, setSupabaseSession] = useState<{ authenticated: boolean; email?: string }>({ authenticated: false })
  useEffect(() => {
    let active = true
    void fetch('./api/auth/supabase/session', { credentials: 'same-origin', cache: 'no-store' })
      .then(async res => res.ok ? await res.json() as { authenticated?: boolean; email?: string } : undefined)
      .then((data) => {
        if (!active || data === undefined) return
        setSupabaseSession({
          authenticated: Boolean(data.authenticated),
          ...typeof data.email === 'string' && data.email.length > 0 ? { email: data.email } : {},
        })
      })
      .catch(() => {})
    return () => { active = false }
  }, [])

  const signedIn = supabaseSession.authenticated
  const label = supabaseSession.email ?? t('signedIn')
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)

  const handleSignOut = (): void => {
    setBusy(true)
    setOpen(false)
    void fetch('./api/auth/supabase/logout', { method: 'POST', credentials: 'same-origin' })
      .finally(() => {
        location.replace('./')
      })
  }

  const handleSignIn = (): void => {
    setOpen(false)
    location.assign('./login')
  }

  return <div className={css.root} data-inset={signedIn && wide}>
    <Menu open={open} side="top" portal autoFocus className={css.anchor} listClassName={signedIn ? undefined : css.signedOutMenu}
      anchor={<button ref={trigger} type="button" className={css.trigger} data-collapsed={!wide} data-signed-out={!signedIn} aria-label={t('menu')}
        aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(value => !value) }}>
        {signedIn
          ? <IconUserOutlineRegular size={14} />
          : <IconEllipsisOutlineMedium size={14} />}
        {wide && <span className={css.label}>{signedIn ? label : t('more')}</span>}
      </button>}
      items={[
        { id: 'settings', label: t('settings'), icon: <IconSettingsOutlineRegular size={14} />,
          ...(settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }) },
        { id: 'contact', label: t('contactUs'), icon: <IconPaperPlaneOutlineRegular size={14} /> },
        ...(signedIn ? [{ id: 'signout', label: t('signOut'), icon: <LogoutIcon />, disabled: busy }]
          : [{ id: 'signin', label: t('signIn'), icon: <IconUserOutlineRegular size={14} /> }]),
      ]}
      onClose={() => { setOpen(false) }}
      onSelect={(id) => {
        if (id === 'settings') { setOpen(false); trigger.current?.focus(); openSettings() }
        else if (id === 'contact') { setOpen(false); contactUs() }
        else if (id === 'signin') handleSignIn()
        else handleSignOut()
      }} />
  </div>
}
