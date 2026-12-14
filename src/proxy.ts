import { NextResponse, type NextRequest } from 'next/server'
import { csrfAction, expireHostOnly } from '@/lib/csrf-cookies'

/**
 * Repairs a stuck Kratos anti-CSRF cookie before a flow page renders (see lib/csrf-cookies).
 * Next requires an absolute Location; nextUrl carries the request's Host, the public one.
 */
export function proxy(request: NextRequest) {
  const action = csrfAction({
    url: request.nextUrl,
    cookieHeader: request.headers.get('cookie'),
    fetchSite: request.headers.get('sec-fetch-site'),
    fetchMode: request.headers.get('sec-fetch-mode'),
  })
  if (action.kind === 'none') return NextResponse.next()

  const res = NextResponse.redirect(new URL(action.location, request.nextUrl), 303)
  res.headers.set('Cache-Control', 'no-store')
  if (action.kind === 'reset') for (const name of action.expire) res.headers.append('Set-Cookie', expireHostOnly(name))
  return res
}

// Must be a literal (statically analysed at build time); keep in step with FLOW_PAGES.
export const config = {
  matcher: ['/login', '/register', '/recovery', '/settings', '/verification', '/oauth2/login'],
}
