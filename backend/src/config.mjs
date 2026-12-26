import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env'));

const rawDbPath = process.env.SQLITE_DB_PATH || 'database/smart_inventory.db';
export const DB_PATH = path.isAbsolute(rawDbPath) ? rawDbPath : path.join(ROOT_DIR, rawDbPath);
export const LOG_DIR = path.join(ROOT_DIR, 'logs');
export const TRACE_LOG_PATH = path.join(LOG_DIR, 'execution_traces.jsonl');
export const FRONTEND_DIST_DIR = path.join(ROOT_DIR, 'frontend', 'dist');

export const PORT = Number(process.env.PORT || 3001);

export function isServerless() {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY);
}

export function getSupabaseConfig() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      ''
  ).trim();
  const isPlaceholder =
    !url ||
    !key ||
    url.includes('your-project-id') ||
    key.includes('your_supabase_');
  if (isPlaceholder) return null;
  return { url, key };
}

export function isSupabaseEnabled() {
  return Boolean(getSupabaseConfig());
}

export function getGeminiApiKey() {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'your_gemini_api_key_here') return '';
  return key;
}

export function setRuntimeGeminiApiKey(key) {
  const cleaned = String(key || '').trim();
  process.env.GEMINI_API_KEY = cleaned;
  return Boolean(cleaned && cleaned !== 'your_gemini_api_key_here');
}

export function getFallbackChain() {
  const raw = process.env.FALLBACK_MODEL_CHAIN || 'gemini-3.8-flash,gemini-3.5-flash-lite,deterministic-fallback';
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!list.includes('deterministic-fallback')) {
    list.push('deterministic-fallback');
  }
  return list;
}
