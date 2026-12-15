import { describe, expect, it } from 'vitest'
import { describeFlowError } from '@/components/flow/flow-error'
import {
  COOKIES_BLOCKED_ID,
  cookieNames,
  csrfAction,
  duplicateCsrfNames,
  expireHostOnly,
  RESET_PARAM,
  type CsrfRequest,
} from './csrf-cookies'

const CSRF = 'csrf_token_806060ca5bf70dff3caa0e5c860002aade9d470a5a4dce73bcfa7b4c9d8b00f2'
const SESSION = 'ory_kratos_session_sandbox'

function req(path: string, cookieHeader: string | null, site: string | null = 'same-origin', mode: string | null = 'navigate'): CsrfRequest {
  return { url: new URL(`https://auth.example.test${path}`), cookieHeader, fetchSite: site, fetchMode: mode }
}

describe('cookieNames', () => {
  it('keeps duplicates and order, reads names only', () => {
    expect(cookieNames(`${CSRF}=a; ${SESSION}=s; ${CSRF}=b`)).toEqual([CSRF, SESSION, CSRF])
  })
  it('handles no header', () => {
    expect(cookieNames(null)).toEqual([])
    expect(cookieNames('')).toEqual([])
  })
})

describe('duplicateCsrfNames', () => {
  it('finds a CSRF name sent twice', () => {
    expect(duplicateCsrfNames([CSRF, SESSION, CSRF])).toEqual([CSRF])
  })
  it('ignores a single CSRF cookie and duplicated non-CSRF cookies', () => {
    expect(duplicateCsrfNames([CSRF, SESSION, SESSION])).toEqual([])
  })
})

describe('expireHostOnly', () => {
  it('has no Domain, Path / and Max-Age 0', () => {
    const c = expireHostOnly(CSRF)
    expect(c.startsWith(`${CSRF}=;`)).toBe(true)
    expect(c).toContain('Path=/')
    expect(c).toContain('Max-Age=0')
    expect(c.toLowerCase()).not.toContain('domain')
  })
})

describe('csrfAction: duplicate cookie', () => {
  it('expires the host-only copy and reloads without the stale flow, keeping the rest', () => {
    const a = csrfAction(req('/login?flow=abc&return_to=https%3A%2F%2Fapp.example.test%2F', `${CSRF}=a; ${SESSION}=s; ${CSRF}=b`))
    expect(a.kind).toBe('reset')
    if (a.kind !== 'reset') return
    expect(a.expire).toEqual([CSRF])
    const next = new URL(a.location, 'https://auth.example.test')
    expect(next.pathname).toBe('/login')
    expect(next.searchParams.has('flow')).toBe(false)
    expect(next.searchParams.get('return_to')).toBe('https://app.example.test/')
    expect(next.searchParams.get(RESET_PARAM)).toBe('1')
  })
  it('keeps the OAuth login_challenge', () => {
    const a = csrfAction(req('/oauth2/login?login_challenge=ch1', `${CSRF}=a; ${CSRF}=b`))
    expect(a.kind).toBe('reset')
    if (a.kind !== 'reset') return
    expect(new URL(a.location, 'https://x.test').searchParams.get('login_challenge')).toBe('ch1')
  })
  it('never touches the session cookie', () => {
    const a = csrfAction(req('/login', `${SESSION}=s1; ${SESSION}=s2; ${CSRF}=a; ${CSRF}=b`))
    expect(a.kind === 'reset' && a.expire).toEqual([CSRF])
  })
  it('redirects only once: no loop when the browser ignores the expiry', () => {
    expect(csrfAction(req(`/login?${RESET_PARAM}=1`, `${CSRF}=a; ${CSRF}=b`))).toEqual({ kind: 'none' })
  })
  it('does nothing with a single CSRF cookie', () => {
    expect(csrfAction(req('/login?flow=abc', `${CSRF}=a; ${SESSION}=s`))).toEqual({ kind: 'none' })
  })
})

describe('csrfAction: blocked cookies', () => {
  it('a fresh flow from Kratos with no CSRF cookie goes to the blocked page', () => {
    const a = csrfAction(req('/login?flow=abc&return_to=https%3A%2F%2Fapp.example.test%2F', null))
    expect(a.kind).toBe('blocked')
    if (a.kind !== 'blocked') return
    const u = new URL(a.location, 'https://x.test')
    expect(u.pathname).toBe('/error')
    expect(u.searchParams.get('id')).toBe(COOKIES_BLOCKED_ID)
    expect(u.searchParams.get('return_to')).toBe('https://app.example.test/')
  })
  it('a flow link opened from elsewhere (mail, another browser) is left alone', () => {
    expect(csrfAction(req('/login?flow=abc', null, 'none'))).toEqual({ kind: 'none' })
    expect(csrfAction(req('/login?flow=abc', null, 'cross-site'))).toEqual({ kind: 'none' })
    expect(csrfAction(req('/login?flow=abc', null, null, null))).toEqual({ kind: 'none' })
  })
  it('a first visit without a flow is left alone', () => {
    expect(csrfAction(req('/login', null))).toEqual({ kind: 'none' })
  })
  it('recovery and verification links are never called blocked', () => {
    expect(csrfAction(req('/verification?flow=abc', null))).toEqual({ kind: 'none' })
    expect(csrfAction(req('/recovery?flow=abc', null))).toEqual({ kind: 'none' })
  })
})

describe('csrfAction: other pages', () => {
  it('ignores pages outside the flow pages', () => {
    expect(csrfAction(req('/welcome', `${CSRF}=a; ${CSRF}=b`))).toEqual({ kind: 'none' })
  })
})

describe('blocked page copy', () => {
  it('describes the blocked id with a restart action', () => {
    const f = describeFlowError({ id: COOKIES_BLOCKED_ID })
    expect(f.title).toMatch(/blocked/i)
    expect(f.action).toBe('restart')
  })
})
