/**
 * Kratos anti-CSRF cookie repair, decided from the raw Cookie header (src/proxy.ts).
 *
 * Duplicate: a browser can hold two `csrf_token_<hash>` cookies with the same name, one host-only
 * (set before `cookies.domain` was configured) and one on the parent domain. Kratos (nosurf) then
 * regenerates the token on every request and only ever rewrites the domain copy, so every flow fetch
 * fails with `security_csrf_violation` until the user deletes cookies by hand. We expire the
 * host-only copy (Set-Cookie without Domain) and reload the page without its stale `flow`.
 *
 * Blocked: Kratos has just set the cookie (its /self-service/<flow>/browser 303 brought us here,
 * same origin) and the browser sent none back. Restarting cannot help; say so.
 *
 * Only cookie names are read, never values.
 */

export const CSRF_COOKIE_PREFIX = 'csrf_token_'
export const RESET_PARAM = 'csrf_reset'
export const COOKIES_BLOCKED_ID = 'browser_cookies_blocked'

/** Pages that render a Kratos flow; the proxy runs only there. */
export const FLOW_PAGES = ['/login', '/register', '/recovery', '/settings', '/verification', '/oauth2/login']
/** Pages Kratos redirects to with ?flow= right after setting its CSRF cookie. */
const FRESH_FLOW_PAGES = ['/login', '/register']

export type CsrfAction =
  | { kind: 'none' }
  | { kind: 'reset'; expire: string[]; location: string }
  | { kind: 'blocked'; location: string }

export interface CsrfRequest {
  url: URL
  cookieHeader: string | null
  /** Sec-Fetch-Site / Sec-Fetch-Mode request headers. */
  fetchSite: string | null
  fetchMode: string | null
}

/** Cookie names in header order, duplicates kept. */
export function cookieNames(header: string | null): string[] {
  if (!header) return []
  return header
    .split(';')
    .map((part) => part.split('=')[0].trim())
    .filter(Boolean)
}

/** CSRF cookie names sent more than once. */
export function duplicateCsrfNames(names: string[]): string[] {
  const seen = new Map<string, number>()
  for (const n of names) if (n.startsWith(CSRF_COOKIE_PREFIX)) seen.set(n, (seen.get(n) ?? 0) + 1)
  return [...seen].filter(([, count]) => count > 1).map(([n]) => n)
}

/** Expires the host-only cookie of that name; the parent-domain copy (it has a Domain) is untouched. */
export function expireHostOnly(name: string): string {
  return `${name}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`
}

export function csrfAction(r: CsrfRequest): CsrfAction {
  const { url } = r
  if (!FLOW_PAGES.includes(url.pathname)) return { kind: 'none' }
  const names = cookieNames(r.cookieHeader)

  const dups = duplicateCsrfNames(names)
  if (dups.length > 0) {
    if (url.searchParams.has(RESET_PARAM)) return { kind: 'none' }
    const next = new URL(url)
    next.searchParams.delete('flow')
    next.searchParams.set(RESET_PARAM, '1')
    return { kind: 'reset', expire: dups, location: `${next.pathname}${next.search}` }
  }

  const freshFromKratos =
    FRESH_FLOW_PAGES.includes(url.pathname) &&
    url.searchParams.has('flow') &&
    r.fetchSite === 'same-origin' &&
    r.fetchMode === 'navigate'
  if (freshFromKratos && !names.some((n) => n.startsWith(CSRF_COOKIE_PREFIX))) {
    const err = new URLSearchParams({ id: COOKIES_BLOCKED_ID })
    const returnTo = url.searchParams.get('return_to')
    if (returnTo) err.set('return_to', returnTo)
    return { kind: 'blocked', location: `/error?${err.toString()}` }
  }

  return { kind: 'none' }
}
