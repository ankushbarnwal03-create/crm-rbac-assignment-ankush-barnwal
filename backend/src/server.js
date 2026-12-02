import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.js';
import { buildApi, ApiError } from './routes.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(here, '../../frontend');

// Only these files are served. Nothing else is readable from disk.
const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100_000) throw new ApiError(413, 'Request body too large');
    chunks.push(chunk);
  }
  if (!size) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'Body must be valid JSON');
  }
}

function send(res, status, headers, payload) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(payload);
}

export function createServer({
  secret = process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  db = createStore(),
} = {}) {
  const api = buildApi({ db, secret });

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');

      if (url.pathname.startsWith('/api/')) {
        const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req) : undefined;
        const result = await api.dispatch({
          method: req.method,
          pathname: url.pathname,
          query: url.searchParams,
          headers: req.headers,
          body,
        });

        if (result.text !== undefined) {
          return send(res, result.status, {
            'Content-Type': result.type,
            'Content-Disposition': `attachment; filename="${result.filename}"`,
          }, result.text);
        }
        return send(res, result.status, { 'Content-Type': 'application/json; charset=utf-8' },
          JSON.stringify(result.body));
      }

      const file = STATIC_FILES[url.pathname];
      if (!file || req.method !== 'GET') {
        return send(res, 404, { 'Content-Type': 'text/plain' }, 'Not found');
      }
      const data = await fs.promises.readFile(path.join(frontendDir, file[0]));
      return send(res, 200, { 'Content-Type': file[1] }, data);
    } catch (err) {
      if (err instanceof ApiError) {
        return send(res, err.status, { 'Content-Type': 'application/json; charset=utf-8' },
          JSON.stringify({ error: err.message, details: err.details }));
      }
      console.error(err);
      return send(res, 500, { 'Content-Type': 'application/json; charset=utf-8' },
        JSON.stringify({ error: 'Internal server error' }));
    }
  });
}
