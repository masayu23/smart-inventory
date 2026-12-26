import crypto from 'node:crypto';
import { buildReport, REPORT_TYPES } from './excel.mjs';
import {
  PORT,
  getFallbackChain,
  getGeminiApiKey,
  setRuntimeGeminiApiKey,
} from './config.mjs';
import { getDbProvider, isUsingSupabase, resetDatabaseForSeed } from './db.mjs';
import {
  appendTrace,
  createProduct,
  decidePurchaseOrder,
  deleteProduct,
  executeTool,
  getDashboardSummary,
  getEnrichedProducts,
  getProductBySku,
  getRecentTraces,
  listPurchaseOrders,
  updateProduct,
} from './tools.mjs';
import {
  ensureSession,
  getSessionMessages,
  listSessions,
  runAgentTurn,
} from './agentHarness.mjs';

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === 'string') {
    const raw = req.body.trim();
    if (!raw) return Promise.resolve({});
    try {
      return Promise.resolve(JSON.parse(raw));
    } catch {
      return Promise.reject(new Error('JSON body tidak valid.'));
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON body tidak valid.'));
      }
    });
    req.on('error', reject);
  });
}

// Proteksi kata sandi (Basic Auth). Aktif jika APP_PASSWORD diisi.
const sha = (s) => crypto.createHash('sha256').update(s).digest();
function isAuthorized(req) {
  const password = process.env.APP_PASSWORD;
  if (!password) return true;
  const [scheme, encoded] = String(req.headers.authorization || '').split(' ');
  if (scheme !== 'Basic' || !encoded) return false;
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const given = decoded.slice(decoded.indexOf(':') + 1);
  return crypto.timingSafeEqual(sha(given), sha(password));
}

export function resolveRequestUrl(req) {
  const host = req.headers?.host || `localhost:${PORT}`;
  const parsedUrl = new URL(req.url || '/', `http://${host}`);
  const rewrittenPath = parsedUrl.searchParams.get('__path');
  if (rewrittenPath !== null) {
    parsedUrl.searchParams.delete('__path');
    parsedUrl.pathname = `/api/${rewrittenPath.replace(/^\/+/, '')}`;
  }
  return parsedUrl;
}

export async function handleApiRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    });
    res.end();
    return true;
  }

  const parsedUrl = resolveRequestUrl(req);
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith('/api/')) return false;

  if (pathname !== '/api/health' && !isAuthorized(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Smart Inventory"' });
    res.end('Perlu kata sandi.');
    return true;
  }

  try {
    if (pathname === '/api/export' && req.method === 'GET') {
      const type = parsedUrl.searchParams.get('type');
      const name = Object.hasOwn(REPORT_TYPES, type) ? type : 'laporan';
      const file = await buildReport(name);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      });
      res.end(file);
      return true;
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        service: 'Smart Inventory Management Agent',
        runtime: process.version,
        db_provider: getDbProvider(),
        has_gemini_key: Boolean(getGeminiApiKey()),
        fallback_chain: getFallbackChain(),
      });
      return true;
    }

    if (pathname === '/api/config/gemini' && req.method === 'POST') {
      const body = await readBody(req);
      const configured = setRuntimeGeminiApiKey(body.apiKey || '');
      sendJson(res, 200, { ok: true, has_gemini_key: configured, fallback_chain: getFallbackChain() });
      return true;
    }

    if (pathname === '/api/dashboard' && req.method === 'GET') {
      sendJson(res, 200, await getDashboardSummary());
      return true;
    }

    if (pathname === '/api/products' && req.method === 'GET') {
      const items = await getEnrichedProducts({
        category: parsedUrl.searchParams.get('category') || 'ALL',
        status: parsedUrl.searchParams.get('status') || 'ALL',
        search: parsedUrl.searchParams.get('search') || '',
        supplierId: parsedUrl.searchParams.get('supplierId') || 'ALL',
        sortBy: parsedUrl.searchParams.get('sortBy') || 'urgency',
      });
      sendJson(res, 200, { total: items.length, items });
      return true;
    }

    if (pathname === '/api/products' && req.method === 'POST') {
      const body = await readBody(req);
      const product = await createProduct(body);
      sendJson(res, 201, { ok: true, product });
      return true;
    }

    const productMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (productMatch) {
      const sku = decodeURIComponent(productMatch[1]);
      if (req.method === 'GET') {
        const product = await getProductBySku(sku);
        if (!product) {
          sendJson(res, 404, { error: `Produk dengan SKU "${sku}" tidak ditemukan.` });
          return true;
        }
        sendJson(res, 200, { product });
        return true;
      }
      if (req.method === 'PUT') {
        const body = await readBody(req);
        const product = await updateProduct(sku, body);
        sendJson(res, 200, { ok: true, product });
        return true;
      }
      if (req.method === 'DELETE') {
        const result = await deleteProduct(sku);
        sendJson(res, 200, { ok: true, ...result });
        return true;
      }
    }

    if (pathname === '/api/suppliers' && req.method === 'GET') {
      sendJson(res, 200, (await executeTool('get_suppliers', {})).result);
      return true;
    }

    if (pathname === '/api/simulate' && req.method === 'POST') {
      const body = await readBody(req);
      const exec = await executeTool('simulate_what_if', body);
      await appendTrace({
        sessionId: 'ui-simulator',
        turnId: 'manual-sim',
        stepIndex: 1,
        eventType: 'tool_call',
        toolName: 'simulate_what_if',
        modelUsed: 'deterministic-ui',
        input: body,
        output: { newly_at_risk_count: exec.result.newly_at_risk_count },
        durationMs: exec.duration_ms,
      });
      sendJson(res, 200, exec.result);
      return true;
    }

    if (pathname === '/api/purchase-orders' && req.method === 'GET') {
      sendJson(res, 200, { orders: await listPurchaseOrders() });
      return true;
    }

    if (pathname === '/api/purchase-orders/draft' && req.method === 'POST') {
      const body = await readBody(req);
      const exec = await executeTool('draft_po', body);
      await appendTrace({
        sessionId: body.sessionId || 'ui-procurement',
        turnId: 'manual-draft',
        stepIndex: 1,
        eventType: 'tool_call',
        toolName: 'draft_po',
        modelUsed: 'deterministic-ui',
        input: body,
        output: { created_count: exec.result.created_count, po_ids: exec.result.created_pos?.map((o) => o.id) },
        durationMs: exec.duration_ms,
      });
      sendJson(res, 200, exec.result);
      return true;
    }

    const decideMatch = pathname.match(/^\/api\/purchase-orders\/([^/]+)\/decide$/);
    if (decideMatch && req.method === 'POST') {
      const poId = decodeURIComponent(decideMatch[1]);
      const body = await readBody(req);
      const result = await decidePurchaseOrder(poId, body.decision, body.note);
      await appendTrace({
        sessionId: body.sessionId || 'human-hitl',
        turnId: 'hitl-decision',
        stepIndex: 1,
        eventType: 'human_approval',
        toolName: 'decide_po',
        modelUsed: 'human-in-the-loop',
        input: { po_id: poId, decision: body.decision, note: body.note || '' },
        output: { status: result.po.status, stock_changes: result.stock_changes },
        durationMs: 1,
      });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/traces' && req.method === 'GET') {
      const sessionId = parsedUrl.searchParams.get('sessionId') || undefined;
      const limit = parsedUrl.searchParams.get('limit') || 80;
      sendJson(res, 200, { traces: await getRecentTraces({ sessionId, limit }) });
      return true;
    }

    if (pathname === '/api/agent/sessions' && req.method === 'GET') {
      sendJson(res, 200, { sessions: await listSessions() });
      return true;
    }

    const sessionMsgMatch = pathname.match(/^\/api\/agent\/sessions\/([^/]+)\/messages$/);
    if (sessionMsgMatch && req.method === 'GET') {
      const sid = decodeURIComponent(sessionMsgMatch[1]);
      const session = await ensureSession(sid);
      sendJson(res, 200, { session, messages: await getSessionMessages(sid) });
      return true;
    }

    if (pathname === '/api/agent/chat' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.message || !String(body.message).trim()) {
        sendJson(res, 400, { error: 'Pesan tidak boleh kosong.' });
        return true;
      }
      const out = await runAgentTurn({
        sessionId: body.sessionId,
        message: String(body.message).trim(),
        forceLocal: Boolean(body.forceLocal),
      });
      sendJson(res, 200, out);
      return true;
    }

    if (pathname === '/api/agent/stream' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.message || !String(body.message).trim()) {
        sendJson(res, 400, { error: 'Pesan tidak boleh kosong.' });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      const emit = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      try {
        await runAgentTurn({
          sessionId: body.sessionId,
          message: String(body.message).trim(),
          forceLocal: Boolean(body.forceLocal),
          emit,
        });
      } catch (err) {
        emit('error', { message: err.message });
      } finally {
        res.end();
      }
      return true;
    }

    if (pathname === '/api/seed/reset' && req.method === 'POST') {
      if (isUsingSupabase()) {
        sendJson(res, 403, { error: 'Reset database demo dinonaktifkan pada mode Supabase.' });
        return true;
      }
      sendJson(res, 200, { ok: true, ...(await resetDatabaseForSeed()) });
      return true;
    }

    sendJson(res, 404, { error: `Endpoint tidak ditemukan: ${pathname}` });
    return true;
  } catch (err) {
    const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
    sendJson(res, status, { error: err.message || 'Internal Server Error' });
    return true;
  }
}
