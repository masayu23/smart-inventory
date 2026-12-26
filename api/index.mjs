import { handleApiRequest } from '../backend/src/router.mjs';

export default async function handler(req, res) {
  const handled = await handleApiRequest(req, res);
  if (!handled) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Endpoint API tidak ditemukan.' }));
  }
}
