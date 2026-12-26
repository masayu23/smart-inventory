import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { FRONTEND_DIST_DIR, PORT } from './config.mjs';
import { getDb, getDbProvider } from './db.mjs';
import { handleApiRequest, resolveRequestUrl } from './router.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(reqPath, res) {
  if (!fs.existsSync(FRONTEND_DIST_DIR)) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        status: 'api_running',
        message: 'Backend Smart Inventory Management Agent aktif. Build frontend belum ditemukan; jalankan vite dev atau npm run build.',
      })
    );
    return;
  }

  let filePath = path.join(FRONTEND_DIST_DIR, reqPath === '/' ? 'index.html' : reqPath);
  if (!filePath.startsWith(FRONTEND_DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(FRONTEND_DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

// Initialize database connection on boot
await getDb();

const server = http.createServer(async (req, res) => {
  const handled = await handleApiRequest(req, res);
  if (handled) return;

  const parsedUrl = resolveRequestUrl(req);
  serveStatic(parsedUrl.pathname, res);
});

server.listen(PORT, () => {
  console.log(`Smart Inventory Management Agent running at http://localhost:${PORT} (DB: ${getDbProvider()})`);
});
