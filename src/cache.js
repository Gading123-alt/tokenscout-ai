// Tiny file-backed TTL cache in data/cache/. Keeps us polite with public
// rate limits and makes repeated scans fast. Keys are hashed to file names.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cacheDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'cache');

function fileFor(key) {
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 24);
  return path.join(cacheDir, `${hash}.json`);
}

export async function cacheGet(key, ttlMs) {
  try {
    const raw = await readFile(fileFor(key), 'utf8');
    const entry = JSON.parse(raw);
    if (Date.now() - entry.storedAt <= ttlMs) return entry.value;
    return undefined;
  } catch {
    return undefined;
  }
}

export async function cacheSet(key, value) {
  try {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(fileFor(key), JSON.stringify({ storedAt: Date.now(), value }), 'utf8');
  } catch {
    // Cache failures must never break a scan.
  }
}

export async function cached(key, ttlMs, producer) {
  const hit = await cacheGet(key, ttlMs);
  if (hit !== undefined) return { value: hit, fromCache: true };
  const value = await producer();
  if (value !== undefined && value !== null) await cacheSet(key, value);
  return { value, fromCache: false };
}
