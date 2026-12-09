// Solana public RPC adapter — the verification layer.
//
// Reads, per token:
//  - mint account (jsonParsed): mintAuthority, freezeAuthority, supply, decimals
//  - pool account signatures: real transaction activity + error rate
//  - largest token accounts: holder concentration (best-effort; the public
//    RPC rate-limits this method hard, so failures degrade gracefully)
//
// All calls are sequential through a rate limiter. Nothing in here throws to
// the caller for data problems: failures are returned as `null` fields and
// the scorer turns them into explicit flags instead of invented numbers.

import { config } from './config.js';
import { fetchJson, makeRateLimiter } from './http.js';
import { cached } from './cache.js';

const schedule = makeRateLimiter(config.solanaMinIntervalMs);
let rpcId = 0;

async function rpc(method, params) {
  return schedule(() => fetchJson(config.solanaRpcUrl, {
    method: 'POST',
    body: { jsonrpc: '2.0', id: ++rpcId, method, params },
    maxAttempts: 3,
  }));
}

export async function getMintInfo(mintAddress) {
  const key = `sol:mint:${mintAddress}`;
  try {
    const { value } = await cached(key, config.cacheTtl.mintInfo, async () => {
      const res = await rpc('getAccountInfo', [mintAddress, { encoding: 'jsonParsed' }]);
      const info = res?.result?.value?.data?.parsed?.info;
      if (!info) return null;
      return {
        mintAuthority: info.mintAuthority ?? null,
        freezeAuthority: info.freezeAuthority ?? null,
        supplyRaw: String(info.supply ?? '0'),
        decimals: Number(info.decimals ?? 0),
        isInitialized: Boolean(info.isInitialized),
        program: res?.result?.value?.data?.program || null,
      };
    });
    return value ?? null;
  } catch {
    return null;
  }
}

export async function getPoolActivity(poolAddress, sampleLimit = 100) {
  const key = `sol:sigs:${poolAddress}:${sampleLimit}`;
  try {
    const { value } = await cached(key, config.cacheTtl.signatures, async () => {
      const res = await rpc('getSignaturesForAddress', [poolAddress, { limit: sampleLimit }]);
      const sigs = res?.result;
      if (!Array.isArray(sigs) || sigs.length === 0) {
        return { sampleSize: 0, errorCount: 0, txPerHour: 0, spanSeconds: 0 };
      }
      const times = sigs.map((s) => s.blockTime).filter((t) => Number.isFinite(t));
      const newest = Math.max(...times);
      const oldest = Math.min(...times);
      const spanSeconds = Math.max(newest - oldest, 0);
      const errorCount = sigs.filter((s) => s.err).length;
      // tx/hour over the sampled window; if all txs share one second, treat
      // the window as one minute (conservative, avoids infinite rates).
      const effectiveSpan = spanSeconds > 0 ? spanSeconds : 60;
      const txPerHour = (sigs.length / effectiveSpan) * 3600;
      return { sampleSize: sigs.length, errorCount, txPerHour, spanSeconds };
    });
    return value ?? null;
  } catch {
    return null;
  }
}

// Returns { top10SharePct } or null when the RPC refuses (common on the
// free public endpoint). Never throws.
export async function getHolderConcentration(mintAddress, supplyRaw, decimals) {
  const key = `sol:largest:${mintAddress}`;
  try {
    const { value } = await cached(key, config.cacheTtl.largestAccounts, async () => {
      const res = await rpc('getTokenLargestAccounts', [mintAddress]);
      const accounts = res?.result?.value;
      if (!Array.isArray(accounts) || accounts.length === 0) return null;
      const supply = Number(supplyRaw);
      if (!Number.isFinite(supply) || supply <= 0) return null;
      const top10 = accounts.slice(0, 10);
      const sum = top10.reduce((acc, a) => acc + Number(a.amount || 0), 0);
      return {
        top10SharePct: (sum / supply) * 100,
        largestAccountsSeen: accounts.length,
        decimals,
      };
    });
    return value ?? null;
  } catch {
    return null;
  }
}
