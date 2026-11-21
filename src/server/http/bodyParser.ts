import type http from 'node:http';
import { ServiceError } from '../services/errors.js';

export const MAX_JSON_BODY_BYTES = 65_536; // 64 KiB

export function hasJsonContentType(req: http.IncomingMessage): boolean {
  const raw = req.headers['content-type'];
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (typeof header !== 'string') return false;
  const mediaType = header.split(';')[0]?.trim().toLowerCase() ?? '';
  return mediaType === 'application/json';
}

function isPlainObject(value: unknown): value is Record<string, any> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export interface ReadJsonBodyOptions {
  maxBytes?: number;
  requireJsonContentType?: boolean;
}

/**
 * Reads and parses a JSON object body with strict Content-Type validation,
 * exact UTF-8 byte-length enforcement, and Plain-Object validation.
 */
export async function readJsonBody(
  req: http.IncomingMessage,
  options: ReadJsonBodyOptions = {}
): Promise<Record<string, any>> {
  const maxBytes = options.maxBytes ?? MAX_JSON_BODY_BYTES;
  const requireJsonContentType = options.requireJsonContentType ?? true;

  if (requireJsonContentType && !hasJsonContentType(req)) {
    throw new ServiceError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Content-Type must be application/json.',
      415
    );
  }

  const rawContentLength = req.headers['content-length'];
  const contentLengthStr = Array.isArray(rawContentLength)
    ? rawContentLength[0]
    : rawContentLength;
  if (contentLengthStr !== undefined) {
    const declaredBytes = Number(contentLengthStr);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      req.pause();
      throw new ServiceError('PAYLOAD_TOO_LARGE', 'Payload too large.', 413);
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      chunks.length = 0;
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), 'utf-8');
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        req.pause();
        fail(new ServiceError('PAYLOAD_TOO_LARGE', 'Payload too large.', 413));
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();

      const rawText = Buffer.concat(chunks, totalBytes).toString('utf-8');
      chunks.length = 0;

      if (!rawText.trim()) {
        resolve({});
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        reject(new ServiceError('INVALID_JSON', 'Invalid JSON format.', 400));
        return;
      }

      if (!isPlainObject(parsed)) {
        reject(
          new ServiceError('INVALID_JSON', 'JSON body must be an object.', 400)
        );
        return;
      }

      resolve(parsed);
    };

    const onError = (err: Error) => {
      fail(err);
    };

    const onAborted = () => {
      fail(new ServiceError('REQUEST_ABORTED', 'Request body aborted.', 400));
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  });
}
