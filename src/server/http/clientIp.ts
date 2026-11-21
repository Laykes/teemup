import type http from 'node:http';

export function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

/**
 * Resolves reverse-proxy trust configuration from explicit options or
 * `TRUSTED_PROXIES` / `TRUST_PROXY` environment variables.
 */
export function resolveTrustedProxies(
  configured?: boolean | string[],
  env: NodeJS.ProcessEnv = process.env
): boolean | Set<string> {
  if (typeof configured === 'boolean') {
    return configured;
  }
  if (Array.isArray(configured)) {
    return new Set(configured.map(normalizeIp).filter(Boolean));
  }

  const rawEnv = (env.TRUSTED_PROXIES ?? env.TRUST_PROXY ?? '').trim();
  if (!rawEnv || rawEnv === '0' || rawEnv.toLowerCase() === 'false') {
    return false;
  }
  if (rawEnv === '1' || rawEnv.toLowerCase() === 'true') {
    return true;
  }

  return new Set(rawEnv.split(',').map(normalizeIp).filter(Boolean));
}

export function hasTrustedProxies(
  configured?: boolean | string[],
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const resolved = resolveTrustedProxies(configured, env);
  return resolved === true || (resolved instanceof Set && resolved.size > 0);
}

export function getClientIp(
  req: http.IncomingMessage,
  trustedProxiesConfig?: boolean | string[],
  env: NodeJS.ProcessEnv = process.env
): string {
  const remoteIp = normalizeIp(req.socket?.remoteAddress ?? '127.0.0.1');
  const trusted = resolveTrustedProxies(trustedProxiesConfig, env);

  if (!trusted) {
    return remoteIp;
  }

  if (trusted instanceof Set && !trusted.has(remoteIp)) {
    return remoteIp;
  }

  const rawForwarded = req.headers['x-forwarded-for'];
  const forwardedHeader = Array.isArray(rawForwarded)
    ? rawForwarded.join(',')
    : rawForwarded;

  if (typeof forwardedHeader === 'string' && forwardedHeader.trim()) {
    const hops = forwardedHeader
      .split(',')
      .map(normalizeIp)
      .filter(Boolean);

    if (hops.length > 0) {
      if (trusted instanceof Set) {
        for (let i = hops.length - 1; i >= 0; i--) {
          if (!trusted.has(hops[i])) {
            return hops[i];
          }
        }
        return hops[0];
      }
      return hops[hops.length - 1];
    }
  }

  return remoteIp;
}
