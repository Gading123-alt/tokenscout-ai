// CoinGecko adapters.
//
// Two CoinGecko surfaces are used:
//  1. GeckoTerminal (CoinGecko's on-chain API) — discovery of brand-new
//     Solana pools and all pool-level market features. Free public tier.
//  2. CoinGecko main API — the listing oracle: resolve a Solana mint to a
//     CoinGecko coin id, and fetch market data for listed coins.
//
// The main-API key (when present) is sent via the header matching
// COINGECKO_KEY_TYPE; with no key we stay on the public tier and lean on the
// cache + rate limiter. See CONCEPT.md §3.

import { config, coingeckoHeaders } from './config.js';
import { fetchJson, makeRateLimiter } from './http.js';
import { cached } from './cache.js';

const cgSchedule = makeRateLimiter(config.cgMinIntervalMs);

// ---------------------------------------------------------------------------
// GeckoTerminal — discovery
// ---------------------------------------------------------------------------

// Returns normalized candidate objects from the newest Solana pools.
// Each candidate carries everything the scorer needs from market data.
export async function fetchNewSolanaPools(pages = 2) {
  const candidates = [];
  for (let page = 1; page <= pages; page++) {
    const url = `${config.geckoterminalBaseUrl}/networks/solana/new_pools?page=${page}`;
    const { value } = await cached(`gt:new_pools:${page}`, config.cacheTtl.newPools, () =>
      fetchJson(url, { headers: { accept: 'application/json' } })
    );
    const rows = Array.isArray(value?.data) ? value.data : [];
    for (const row of rows) {
      const normalized = normalizePool(row, value?.included);
      if (normalized) candidates.push(normalized);
    }
    if (rows.length === 0) break;
  }
  // Dedupe by mint: keep the deepest pool per token.
  const byMint = new Map();
  for (const c of candidates) {
    const prev = byMint.get(c.mintAddress);
    if (!prev || c.reserveUsd > prev.reserveUsd) byMint.set(c.mintAddress, c);
  }
  return [...byMint.values()];
}

function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function normalizePool(row, included) {
  const a = row?.attributes;
  if (!a) return null;
  const rel = row.relationships || {};
  const baseTokenId = rel.base_token?.data?.id || '';
  const mintAddress = baseTokenId.replace(/^solana_/, '');
  if (!mintAddress) return null;

  // Token metadata lives in the `included` array of the same response.
  let tokenMeta = null;
  if (Array.isArray(included)) {
    tokenMeta = included.find((t) => t.type === 'token' && t.id === baseTokenId) || null;
  }
  const tx = a.transactions || {};
  const vol = a.volume_usd || {};
  const pc = a.price_change_percentage || {};

  return {
    poolAddress: a.address,
    mintAddress,
    name: tokenMeta?.attributes?.name || (a.name || '').split('/')[0].trim() || 'Unknown',
    symbol: tokenMeta?.attributes?.symbol || (a.name || '').split('/')[0].trim() || '?',
    imageUrl: tokenMeta?.attributes?.image_url || null,
    poolName: a.name || '',
    dexId: rel.dex?.data?.id || null,
    createdAt: a.pool_created_at || null,
    priceUsd: num(a.base_token_price_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    reserveUsd: num(a.reserve_in_usd),
    volumeUsd: { h1: num(vol.h1), h6: num(vol.h6), h24: num(vol.h24) },
    priceChangePct: { h1: num(pc.h1), h6: num(pc.h6), h24: num(pc.h24) },
    txns: {
      h1: tx.h1 || { buys: 0, sells: 0, buyers: 0, sellers: 0 },
      h24: tx.h24 || { buys: 0, sells: 0, buyers: 0, sellers: 0 },
    },
  };
}

// ---------------------------------------------------------------------------
// CoinGecko main API — listing oracle + market data
// ---------------------------------------------------------------------------

// Resolve a Solana mint address to a CoinGecko coin id (or null if unlisted).
// Cached for 24h: listing status changes slowly and this endpoint is the
// most rate-limited one we use.
export async function lookupCoinByMint(mintAddress) {
  const key = `cg:contract:solana:${mintAddress}`;
  try {
    const { value } = await cached(key, config.cacheTtl.contractLookup, () =>
      cgSchedule(() => fetchJson(
        `${config.coingeckoBaseUrl}/coins/solana/contract/${mintAddress}`,
        { headers: coingeckoHeaders() }
      ))
    );
    if (!value || !value.id) return { listed: false, coinId: null };
    return {
      listed: true,
      coinId: value.id,
      name: value.name || null,
      symbol: value.symbol ? String(value.symbol).toUpperCase() : null,
    };
  } catch {
    // 404 = not listed. Other errors also land here; treat as "unknown",
    // which the scorer records as unlisted-but-flagged via data quality.
    return { listed: false, coinId: null };
  }
}

// Market data for a set of CoinGecko coin ids (market cap, rank, volume).
export async function fetchMarkets(coinIds) {
  const ids = [...new Set(coinIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const key = `cg:markets:${ids.sort().join(',')}`;
  try {
    const { value } = await cached(key, config.cacheTtl.markets, () =>
      cgSchedule(() => fetchJson(
        `${config.coingeckoBaseUrl}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids.join(','))}&price_change_percentage=24h`,
        { headers: coingeckoHeaders() }
      ))
    );
    const map = new Map();
    for (const row of Array.isArray(value) ? value : []) {
      map.set(row.id, {
        marketCapUsd: num(row.market_cap),
        marketCapRank: row.market_cap_rank ?? null,
        totalVolumeUsd: num(row.total_volume),
        priceUsd: num(row.current_price),
      });
    }
    return map;
  } catch {
    return new Map();
  }
}
