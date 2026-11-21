import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_CLIENT_DIST_DIR = path.resolve(
  __dirname,
  '../../../dist/client'
);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export const STATIC_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

async function statFileOrNull(filePath: string): Promise<fs.Stats | null> {
  try {
    const stats = await fs.promises.stat(filePath);
    return stats.isFile() ? stats : null;
  } catch {
    return null;
  }
}

async function dirExists(dirPath: string): Promise<boolean> {
  try {
    const stats = await fs.promises.stat(dirPath);
    return stats.isDirectory();
  } catch {
    return false;
  }
}

function sendStaticFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
  stat: fs.Stats,
  contentType: string
): void {
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    ...STATIC_SECURITY_HEADERS,
  };

  if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
    res.writeHead(200, headers);
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', (err) => {
    console.error(`[StaticAssets] Failed to stream ${filePath}:`, err);
    if (!res.headersSent) {
      res.writeHead(500, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...STATIC_SECURITY_HEADERS,
      });
      res.end('Internal Server Error');
    } else if (!res.writableEnded) {
      res.destroy();
    }
  });

  res.on('close', () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  });

  res.writeHead(200, headers);
  stream.pipe(res);
}

/**
 * Asynchronously serves built client assets for GET/HEAD requests with
 * path-traversal protection, stream error handling, and security headers.
 */
export async function serveStaticAsset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  staticDir = DEFAULT_CLIENT_DIST_DIR
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }

  if (!(await dirExists(staticDir))) {
    return false;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }

  if (decodedPath.includes('\0')) {
    return false;
  }

  const resolvedRoot = path.resolve(staticDir);
  let safePath = path
    .normalize(decodedPath)
    .replace(/^(\.\.(\/|\\|$))+/, '');
  if (safePath === '/' || safePath === '') {
    safePath = '/index.html';
  }
  const filePath = path.resolve(resolvedRoot, safePath.replace(/^[/\\]+/, ''));
  if (!filePath.startsWith(resolvedRoot + path.sep)) {
    return false;
  }

  const fileStat = await statFileOrNull(filePath);
  if (fileStat) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    sendStaticFile(req, res, filePath, fileStat, contentType);
    return true;
  }

  const indexHtml = path.join(resolvedRoot, 'index.html');
  const indexStat = await statFileOrNull(indexHtml);
  if (indexStat) {
    sendStaticFile(
      req,
      res,
      indexHtml,
      indexStat,
      'text/html; charset=utf-8'
    );
    return true;
  }

  return false;
}
