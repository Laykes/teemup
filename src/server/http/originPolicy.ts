import type http from 'node:http';

/**
 * Shared Origin validation for WebSocket handshakes (CSWSH protection) and
 * mutating HTTP API endpoints (CSRF protection).
 */
export function isOriginAllowed(
  req: http.IncomingMessage,
  allowedOriginsConfig?: string[],
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const rawOrigin = req.headers.origin;
  const envOrigins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);
  const configuredOrigins = (allowedOriginsConfig ?? envOrigins)
    .map((o) => o.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);

  if (!rawOrigin) {
    const secFetchSite =
      typeof req.headers['sec-fetch-site'] === 'string'
        ? req.headers['sec-fetch-site'].trim().toLowerCase()
        : '';
    if (secFetchSite === 'cross-site') {
      return false;
    }

    if (env.NODE_ENV === 'production' || configuredOrigins.length > 0) {
      return false;
    }
    return true;
  }

  if (typeof rawOrigin !== 'string' || rawOrigin === 'null') {
    return false;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(rawOrigin);
  } catch {
    return false;
  }

  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false;
  }

  const normalizedOrigin = originUrl.origin.toLowerCase();
  const originHost = originUrl.host.toLowerCase();

  if (configuredOrigins.length > 0) {
    return configuredOrigins.some(
      (allowed) => allowed === normalizedOrigin || allowed === originHost
    );
  }

  const reqHost = (req.headers.host ?? '').trim().toLowerCase();
  if (!reqHost) {
    return false;
  }

  if (originHost === reqHost) {
    return true;
  }

  // Allow Vite dev server origin when running locally outside production
  if (
    env.NODE_ENV !== 'production' &&
    (originHost === 'localhost:5173' || originHost === '127.0.0.1:5173') &&
    (reqHost.startsWith('localhost:') || reqHost.startsWith('127.0.0.1:'))
  ) {
    return true;
  }

  return false;
}
