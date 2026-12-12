/** Remote-owned anonymous login document, without Client boot data. */
import { loginLocales } from './login-locales.ts'

/** Public capabilities shown by the anonymous login page. */
export interface AuthenticationPageOptions {
  /** Whether the default Token provider has published its login entry. */
  readonly tokenLoginEnabled: boolean
  /** Whether the Remote provider accepts device-pairing requests. */
  readonly pairingEnabled?: boolean
}

const pageStyle = `
:root{color-scheme:dark;font-family:var(--dsw-font-family,-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;background:#121010;color:#F2E9D8}
body{margin:0;min-height:100dvh;background:radial-gradient(circle at 50% 15%,rgba(200,162,90,0.08),transparent 55%),#121010}
.page{display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:100dvh;padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
.card{display:flex;flex-direction:column;gap:16px;box-sizing:border-box;min-width:0;width:100%;max-width:400px;padding:28px;border:1px solid rgba(212,176,106,0.2);border-radius:16px;background:#1A1614;box-shadow:0 24px 60px rgba(0,0,0,0.55)}
.brand{display:flex;align-items:center;gap:10px}
.brand-name{font-size:18px;font-weight:600;letter-spacing:-0.01em;color:#F2E9D8}
h1{margin:0;font-size:20px;line-height:1.3;font-weight:600;color:#F2E9D8}
p{margin:0;font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.description{color:#BCAE99;font-size:13px}
.tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:4px;border-radius:10px;background:#121010;border:1px solid rgba(212,176,106,0.12)}
.tab{min-height:36px;border-radius:7px;font-size:13px;font-weight:500;background:transparent;color:#948673;border:0;cursor:pointer}
.tab[aria-selected="true"]{background:#2A231E;color:#F2E9D8}
form{display:flex;flex-direction:column;gap:12px;min-width:0}
.field{display:flex;flex-direction:column;gap:6px}
label{font-size:13px;font-weight:500;color:#BCAE99}
input,button[type="submit"]{box-sizing:border-box;min-width:0;min-height:44px;padding:10px 12px;font:inherit;font-size:14px;line-height:1.5;border-radius:8px}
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
.oauth-btn:disabled{cursor:wait;opacity:.6}
button:focus-visible{outline:2px solid #C8A25A;outline-offset:2px}
@media(pointer:coarse){input{font-size:16px;line-height:24px}}
`

function documentHtml(title: string, content: string, script: string, pairingEnabled = false): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${title}</title><style>${pageStyle}</style></head><body><main class="page"><section class="card" aria-labelledby="title">${content}</section></main><script>${script}</script>${pairingEnabled ? '<script defer src="./pairing/client.js"></script>' : ''}</body></html>`
}

/**
 * Submit a Token through its own HTTP exchange without starting Client plugins.
 * Failed submissions remain on this page; page departure cancels an in-flight request.
 * @param locales - public copy embedded beside the entry.
 * @param exchangeQr - QR exchange initializer embedded with this function; defaults to the root-entry handler.
 */
export function enterAuthenticationPage(
  _locales?: typeof loginLocales,
  _exchangeQr?: (locales: typeof loginLocales) => void,
): void {
  const clean = new URL(location.href)
  const rawHash = location.hash.startsWith('#') ? location.hash.slice(1) : ''
  clean.searchParams.delete('token')
  clean.hash = ''
  history.replaceState(null, '', clean)

  let mode: 'login' | 'signup' = 'login'
  const tabLogin = document.getElementById('tab-login') as HTMLButtonElement | null
  const tabSignup = document.getElementById('tab-signup') as HTMLButtonElement | null
  const form = document.getElementById('supabase-form') as HTMLFormElement | null
  const emailInput = document.getElementById('email') as HTMLInputElement | null
  const passwordInput = document.getElementById('password') as HTMLInputElement | null
  const submit = document.getElementById('auth-submit') as HTMLButtonElement | null
  const googleBtn = document.getElementById('google-btn') as HTMLButtonElement | null
  const errorEl = document.getElementById('auth-error') as HTMLElement | null
  const successEl = document.getElementById('auth-success') as HTMLElement | null

  if (!tabLogin || !tabSignup || !form || !emailInput || !passwordInput || !submit || !errorEl || !successEl) return

  if (rawHash) {
    const hashParams = new URLSearchParams(rawHash)
    const oauthError = hashParams.get('error_description') ?? hashParams.get('error')
    const accessToken = hashParams.get('access_token')
    if (oauthError) {
      errorEl.textContent = oauthError
    } else if (accessToken) {
      if (googleBtn) googleBtn.disabled = true
      submit.disabled = true
      successEl.textContent = 'Completing Google sign-in…'
      void fetch('./api/auth/supabase/oauth-session', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ access_token: accessToken }),
      })
        .then(async (res) => {
          const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string }
          if (!res.ok || !data.ok) {
            successEl.textContent = ''
            errorEl.textContent = data.error ?? 'Google sign-in verification failed.'
            if (googleBtn) googleBtn.disabled = false
            submit.disabled = false
            return
          }
          location.replace('./')
        })
        .catch(() => {
          successEl.textContent = ''
          errorEl.textContent = 'Network error completing Google sign-in.'
          if (googleBtn) googleBtn.disabled = false
          submit.disabled = false
        })
      return
    }
  }

  if (googleBtn) {
    googleBtn.addEventListener('click', () => {
      googleBtn.disabled = true
      location.assign('./api/auth/supabase/oauth?provider=google')
    })
  }

  const setMode = (next: 'login' | 'signup'): void => {
    mode = next
    const nameField = document.getElementById('name-field')
    const nameInput = document.getElementById('full-name') as HTMLInputElement | null
    const titleEl = document.getElementById('title')
    tabLogin.setAttribute('aria-selected', String(next === 'login'))
    tabSignup.setAttribute('aria-selected', String(next === 'signup'))
    if (titleEl) titleEl.textContent = next === 'login' ? 'Sign in to Harpy AI' : 'Create your Harpy AI account'
    if (nameField) nameField.hidden = next === 'login'
    if (nameInput) nameInput.required = next === 'signup'
    submit.textContent = next === 'login' ? 'Sign in' : 'Create account'
    passwordInput.autocomplete = next === 'login' ? 'current-password' : 'new-password'
    errorEl.textContent = ''
    successEl.textContent = ''
  }

  tabLogin.addEventListener('click', () => { setMode('login') })
  tabSignup.addEventListener('click', () => { setMode('signup') })

  let pending = false
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (pending) return
    errorEl.textContent = ''
    successEl.textContent = ''
    const nameInput = document.getElementById('full-name') as HTMLInputElement | null
    const name = nameInput?.value.trim() ?? ''
    const email = emailInput.value.trim()
    const password = passwordInput.value
    if (mode === 'signup' && !name) {
      errorEl.textContent = 'Please enter your full name.'
      return
    }
    if (!email || !password) {
      errorEl.textContent = 'Please enter both email and password.'
      return
    }
    pending = true
    submit.disabled = true
    submit.textContent = mode === 'login' ? 'Signing in…' : 'Creating account…'
    const endpoint = mode === 'login' ? './api/auth/supabase/login' : './api/auth/supabase/signup'
    void fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(mode === 'signup' ? { name, email, password } : { email, password }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({})) as { ok?: boolean; session?: boolean; error?: string; message?: string }
        if (!res.ok || !data.ok) {
          errorEl.textContent = data.error ?? 'Authentication failed.'
          return
        }
        if (mode === 'signup' && data.session === false) {
          successEl.textContent = data.message ?? 'Account created. Check your email to confirm, then sign in.'
          setMode('login')
          return
        }
        location.replace('./')
      })
      .catch(() => {
        errorEl.textContent = 'Network error. Please try again.'
      })
      .finally(() => {
        pending = false
        submit.disabled = false
        submit.textContent = mode === 'login' ? 'Sign in' : 'Create account'
      })
  })
}

/**
 * Render Harpy AI's Supabase Sign-In / Sign-Up login page.
 * @param _options - Legacy token/pairing options (retained for signature compatibility).
 * @returns complete HTML document for the Harpy AI Supabase authentication page.
 */
export function renderAuthenticationPage(_options: AuthenticationPageOptions): string {
  const logoSvg = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.53 4.94Q6.55 4.82 7.14 5.15Q7.72 5.48 8.52 5.80Q9.31 6.13 10.29 6.41Q11.28 6.69 11.98 6.81Q12.68 6.93 13.71 6.93Q14.74 6.93 14.22 6.79Q13.71 6.65 13.19 6.36Q12.68 6.08 12.26 5.69Q11.84 5.29 11.77 5.15Q11.70 5.01 12.37 5.24Q13.05 5.48 14.17 5.59Q15.30 5.71 15.97 5.90Q16.65 6.08 17.05 6.29Q17.45 6.51 17.82 6.83Q18.20 7.16 18.50 7.60Q18.80 8.05 18.97 8.56Q19.13 9.08 19.13 9.43Q19.13 9.78 18.94 9.40Q18.76 9.03 18.36 8.68Q17.96 8.33 17.33 8.12Q16.70 7.91 16.23 7.91Q15.76 7.91 16.16 8.10Q16.56 8.28 16.75 8.49Q16.93 8.70 16.28 8.75Q15.62 8.80 14.97 9.17Q14.31 9.54 14.10 9.59Q13.89 9.64 14.88 9.62Q15.86 9.59 15.69 10.18Q15.53 10.76 15.27 11.16Q15.02 11.56 14.60 12.00Q14.17 12.44 13.17 13.22Q12.16 13.99 11.37 14.81Q10.57 15.62 10.01 16.61Q9.45 17.59 9.29 18.34Q9.12 19.08 9.54 18.31Q9.97 17.54 10.36 17.14Q10.76 16.75 11.11 16.51Q11.46 16.28 12.37 15.97Q13.29 15.67 14.99 15.65Q16.70 15.62 17.05 15.55Q17.40 15.48 17.66 15.27Q17.92 15.06 18.20 14.50Q18.48 13.94 18.90 13.47Q19.32 13.01 19.79 12.65Q20.25 12.30 21.26 11.77Q22.26 11.23 21.40 15.81Q20.53 20.39 20.25 20.84Q19.97 21.28 18.15 22.24Q16.33 23.20 16.75 21.12Q17.17 19.04 17.12 18.69Q17.07 18.34 16.91 18.17Q16.75 18.01 16.42 17.92Q16.09 17.82 14.85 17.82Q13.61 17.82 12.87 17.96Q12.12 18.10 11.39 18.43Q10.67 18.76 10.18 19.20Q9.69 19.65 9.38 20.09Q9.08 20.53 8.63 20.93Q8.19 21.33 7.72 21.63Q7.25 21.94 6.39 22.31Q5.52 22.69 5.94 20.53Q6.36 18.38 6.53 17.89Q6.69 17.40 7.18 16.63Q7.67 15.86 8.19 15.37Q8.70 14.88 9.17 14.57Q9.64 14.27 9.59 14.20Q9.54 14.13 9.24 14.06Q8.94 13.99 8.61 13.80Q8.28 13.61 8.00 13.38Q7.72 13.15 7.53 12.87Q7.35 12.58 8.21 12.58Q9.08 12.58 9.90 12.42Q10.71 12.26 10.22 12.16Q9.73 12.07 9.43 11.93Q9.12 11.79 9.03 11.81Q8.94 11.84 8.91 11.74Q8.89 11.65 8.56 11.46Q8.24 11.28 7.84 10.90Q7.44 10.53 7.11 10.06Q6.79 9.59 6.67 9.29Q6.55 8.98 7.65 9.26Q8.75 9.54 9.90 9.59Q11.04 9.64 10.15 9.24Q9.26 8.84 8.61 8.26Q7.95 7.67 7.63 7.23Q7.30 6.79 7.02 6.25Q6.74 5.71 6.62 5.38Q6.51 5.06 6.53 4.94Z" fill="#F2E9D8"/><path d="M2.20 1.69Q2.25 0.89 2.97 1.83Q3.70 2.76 4.49 3.42Q5.29 4.07 5.92 4.45Q6.55 4.82 6.53 4.94Q6.51 5.06 6.62 5.38Q6.74 5.71 7.11 6.39Q7.49 7.07 7.72 7.37Q7.95 7.67 8.61 8.26Q9.26 8.84 8.47 8.73Q7.67 8.61 7.09 8.42Q6.51 8.24 5.62 7.74Q4.73 7.25 4.21 6.79Q3.70 6.32 3.23 5.62Q2.76 4.92 2.58 4.38Q2.39 3.84 2.27 3.16Q2.16 2.48 2.20 1.69Z M2.16 6.76Q2.11 6.27 2.25 6.34Q2.39 6.41 2.39 6.51Q2.39 6.60 2.67 6.86Q2.95 7.11 3.44 7.46Q3.93 7.81 4.59 8.17Q5.24 8.52 5.90 8.75Q6.55 8.98 6.67 9.29Q6.79 9.59 7.11 10.06Q7.44 10.53 7.84 10.90Q8.24 11.28 8.56 11.46Q8.89 11.65 8.91 11.74Q8.94 11.84 8.12 11.79Q7.30 11.74 6.83 11.63Q6.36 11.51 5.69 11.23Q5.01 10.95 4.63 10.69Q4.26 10.43 3.75 9.92Q3.23 9.40 2.93 8.91Q2.62 8.42 2.41 7.84Q2.20 7.25 2.16 6.76Z M5.06 12.09Q4.92 11.79 5.03 11.79Q5.15 11.79 5.62 12.02Q6.08 12.26 6.76 12.40Q7.44 12.54 7.39 12.58Q7.35 12.63 7.42 12.75Q7.49 12.87 7.88 13.24Q8.28 13.61 8.94 13.92Q9.59 14.22 8.75 14.22Q7.91 14.22 7.14 13.92Q6.36 13.61 5.78 13.01Q5.20 12.40 5.06 12.09Z" fill="#C29650"/></svg>'
  const googleSvg = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.8-5.5 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12S6.7 21.6 12 21.6c6.9 0 9.2-4.8 9.2-7.3 0-.5-.1-.9-.1-1.3H12z"/><path fill="#34A853" d="M3.5 7.3l3.2 2.3C7.6 7.8 9.6 6.4 12 6.4c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 8.3 2.4 5.1 4.5 3.5 7.3z"/><path fill="#FBBC05" d="M12 21.6c2.5 0 4.7-.8 6.3-2.3l-2.9-2.4c-.8.6-1.9 1-3.4 1-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5C4.8 19.3 8.1 21.6 12 21.6z"/><path fill="#4285F4" d="M21.2 14.3c.1-.4.1-.8.1-1.3h-9.3v3.9h5.5c-.3 1.3-1 2.4-2.1 3.1l2.9 2.4c1.7-1.6 2.9-3.9 2.9-8.1z"/></svg>'
  const content = `<div class="brand">${logoSvg}<span class="brand-name">Harpy AI</span></div><h1 id="title">Sign in to Harpy AI</h1><p class="description">Sign in to access your Harpy AI workspace.</p><button id="google-btn" class="oauth-btn" type="button">${googleSvg}<span>Continue with Google</span></button><div class="divider"><span>or</span></div><div class="tabs" role="tablist"><button id="tab-login" class="tab" type="button" role="tab" aria-selected="true">Sign in</button><button id="tab-signup" class="tab" type="button" role="tab" aria-selected="false">Create account</button></div><form id="supabase-form"><div id="name-field" class="field" hidden><label for="full-name">Full name</label><input id="full-name" type="text" name="name" placeholder="Your full name" autocomplete="name" /></div><div class="field"><label for="email">Email</label><input id="email" type="email" name="email" placeholder="you@example.com" required autocomplete="email" /></div><div class="field"><label for="password">Password</label><input id="password" type="password" name="password" placeholder="••••••••" required autocomplete="current-password" minlength="6" /></div><p id="auth-error" class="error" role="alert"></p><p id="auth-success" class="success" role="status"></p><button id="auth-submit" type="submit">Sign in</button></form>`
  return documentHtml('Sign in — Harpy AI', content, `(${enterAuthenticationPage.toString()})()`, false)
}

/**
 * Exchange an invitation fragment while retaining the ordinary sign-in choices.
 * @param locales - copy embedded with the root-page initializer.
 */
export function enterBrowser(locales: typeof loginLocales): void {
  const current = new URL(location.href)
  const token = current.hash.slice(1)
  if (current.searchParams.get('login') !== 'qr' && token.length === 0) return
  const clean = new URL(current.pathname, current)
  history.replaceState(null, '', clean)
  const target = new URL(clean)
  target.searchParams.set('login', 'qr')
  const t = locales[document.documentElement.lang === 'zh' ? 'zh' : 'en']
  const notice = document.getElementById('qr-notice') as HTMLElement
  const status = document.getElementById('status') as HTMLElement
  const open = document.getElementById('open') as HTMLAnchorElement
  notice.hidden = false
  open.textContent = t.open
  // Object methods keep Host-side name helpers out of the serialized browser script.
  const { showError } = {
    showError(this: void, message: string, checkApp = false): void {
      status.textContent = message
      status.setAttribute('role', 'alert')
      notice.dataset.state = 'error'
      open.hidden = !checkApp
    },
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    showError(t.invalid)
    return
  }
  status.textContent = t.pending
  const lifetime = new AbortController()
  const abort = lifetime.abort.bind(lifetime, undefined)
  window.addEventListener('pagehide', abort, { once: true })
  void fetch(`${target.pathname}${target.search}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'content-type': 'text/plain' },
    body: token,
    signal: lifetime.signal,
  }).then((response) => {
    if (lifetime.signal.aborted) return
    switch (response.status) {
      case 204: location.replace('./'); break
      case 410: showError(t.invalid); break
      case 403: showError(t.forbidden); break
      case 503: showError(t.unavailable); break
      default: showError(t.failed)
    }
  }).catch(() => {
    // A lost response may follow a successful single-use exchange; the app link checks that outcome.
    if (!lifetime.signal.aborted) showError(t.networkFailed, true)
  }).finally(() => { window.removeEventListener('pagehide', abort) })
}
