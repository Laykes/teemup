export const GUEST_COOKIE_NAME = 'ta_guest';
export const DEFAULT_GUEST_COOKIE_MAX_AGE_SEC = 7 * 24 * 60 * 60; // 7 days

export type GuestTokenSource = 'cookie' | 'header' | 'body';

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const list: Record<string, string> = {};
  if (!cookieHeader) return list;

  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const key = pair.substring(0, idx).trim();
    const val = pair.substring(idx + 1).trim();
    try {
      list[key] = decodeURIComponent(val);
    } catch {
      list[key] = val;
    }
  }
  return list;
}

export function buildGuestCookie(
  token: string,
  maxAgeSec = DEFAULT_GUEST_COOKIE_MAX_AGE_SEC
): string {
  const isProd = process.env.NODE_ENV === 'production';
  const secure = isProd ? '; Secure' : '';
  return `${GUEST_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

export function clearGuestCookie(): string {
  const isProd = process.env.NODE_ENV === 'production';
  const secure = isProd ? '; Secure' : '';
  return `${GUEST_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/**
 * Resolves the first non-empty guest token across safe HTTP/WS inputs in
 * precedence order (never from URL query strings).
 */
export function extractGuestToken(
  sources: {
    cookieHeader?: string;
    headerToken?: string | string[];
    bodyToken?: unknown;
  },
  order: readonly GuestTokenSource[]
): { token: string; fromCookie: boolean } {
  const cookies = parseCookies(sources.cookieHeader);
  const rawHeader = Array.isArray(sources.headerToken)
    ? sources.headerToken[0]
    : sources.headerToken;

  const values: Record<GuestTokenSource, string> = {
    cookie: (cookies[GUEST_COOKIE_NAME] ?? '').trim(),
    header: typeof rawHeader === 'string' ? rawHeader.trim() : '',
    body: sources.bodyToken != null ? String(sources.bodyToken).trim() : '',
  };

  for (const source of order) {
    const token = values[source];
    if (token) {
      return { token, fromCookie: source === 'cookie' };
    }
  }

  return { token: '', fromCookie: false };
}
