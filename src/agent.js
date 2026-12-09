// TokenScout AI — agent orchestrator.
//
// One scan cycle:
//   DISCOVER (GeckoTerminal new Solana pools)
//   -> TRIAGE (rank by reserve, pick top N for full verification)
//   -> VERIFY (Solana RPC: mint authorities, pool activity, holder spread)
//   -> CROSS-CHECK (CoinGecko main API listing + market data)
//   -> SCORE (deterministic engine, src/score.js)
//   -> REPORT (data/latest.json + history snapshot + Markdown report)
//
// Run: `npm run scan`. Exits non-zero only on total discovery failure;
// per-token verification failures degrade into flags, never crashes.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { config } from './config.js';
import { fetchNewSolanaPools, lookupCoinByMint, fetchMarkets } from './coingecko.js';
import { getMintInfo, getPoolActivity, getHolderConcentration } from './solana.js';
import { scoreToken } from './score.js';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(rootDir, 'data');

const fmtUsd = (n) => (n == null || !Number.isFinite(n)) ? '—'
  : n >= 1 ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  : `$${n.toPrecision(2)}`;

export async function runScan({ log = console.log } = {}) {
  const startedAt = new Date();
  log(`[tokenscout] scan started ${startedAt.toISOString()}`);

  // 1) DISCOVER -------------------------------------------------------------
  const candidates = await fetchNewSolanaPools(config.poolPages);
  log(`[tokenscout] discovered ${candidates.length} unique tokens from new Solana pools`);
  if (candidates.length === 0) throw new Error('Discovery returned zero candidates');

  // 2) TRIAGE ---------------------------------------------------------------
  const byReserve = [...candidates].sort((a, b) => b.reserveUsd - a.reserveUsd);
  const verifySet = new Set(byReserve.slice(0, config.verifyTopN).map((c) => c.mintAddress));

  // 3+4) VERIFY + CROSS-CHECK ----------------------------------------------
  const tokens = [];
  const coinIdsToFetch = [];
  const listingByMint = new Map();

  for (const c of candidates) {
    const verified = verifySet.has(c.mintAddress);
    let mint = null, activity = null, holders = null, listing = { listed: null, coinId: null };

    if (verified) {
      mint = await getMintInfo(c.mintAddress);
      activity = await getPoolActivity(c.poolAddress, config.signatureSample);
      if (mint) holders = await getHolderConcentration(c.mintAddress, mint.supplyRaw, mint.decimals);
      listing = await lookupCoinByMint(c.mintAddress);
      if (listing.coinId) coinIdsToFetch.push(listing.coinId);
    }
    listingByMint.set(c.mintAddress, listing);
    tokens.push({ candidate: c, verified, mint, activity, holders, listing });
  }

  const markets = await fetchMarkets(coinIdsToFetch);

  // 5) SCORE ------------------------------------------------------------------
  const now = Date.now();
  const results = tokens.map(({ candidate: c, verified, mint, activity, holders, listing }) => {
    const market = listing.coinId ? markets.get(listing.coinId) : null;
    const score = scoreToken({
      reserveUsd: c.reserveUsd,
      volume24hUsd: c.volumeUsd.h24,
      priceChange24hPct: c.priceChangePct.h24,
      buys24h: c.txns.h24.buys,
      sells24h: c.txns.h24.sells,
      createdAtMs: c.createdAt ? Date.parse(c.createdAt) : null,
      cgListed: listing.listed,
      mint,
      activity,
      holders,
    }, now);

    return {
      mintAddress: c.mintAddress,
      poolAddress: c.poolAddress,
      name: c.name,
      symbol: c.symbol,
      imageUrl: c.imageUrl,
      dexId: c.dexId,
      verifiedOnChain: verified,
      createdAt: c.createdAt,
      ageHours: c.createdAt ? Math.round(((now - Date.parse(c.createdAt)) / 3_600_000) * 10) / 10 : null,
      priceUsd: c.priceUsd,
      fdvUsd: c.fdvUsd,
      marketCapUsd: market?.marketCapUsd ?? c.marketCapUsd ?? null,
      marketCapRank: market?.marketCapRank ?? null,
      reserveUsd: c.reserveUsd,
      volumeUsd: c.volumeUsd,
      priceChangePct: c.priceChangePct,
      txns24h: c.txns.h24,
      coingecko: { listed: listing.listed, coinId: listing.coinId },
      onchain: {
        mintAuthority: mint ? mint.mintAuthority : undefined,
        freezeAuthority: mint ? mint.freezeAuthority : undefined,
        decimals: mint?.decimals,
        txPerHour: activity ? Math.round(activity.txPerHour * 100) / 100 : null,
        activitySampleSize: activity?.sampleSize ?? null,
        activityErrorCount: activity?.errorCount ?? null,
        top10SharePct: holders ? Math.round(holders.top10SharePct * 10) / 10 : null,
      },
      links: {
        coingecko: listing.coinId ? `https://www.coingecko.com/en/coins/${listing.coinId}` : null,
        geckoterminal: `https://www.geckoterminal.com/solana/pools/${c.poolAddress}`,
        solscan: `https://solscan.io/token/${c.mintAddress}`,
      },
      score,
    };
  }).sort((a, b) => b.score.total - a.score.total);

  // 6) REPORT -----------------------------------------------------------------
  const report = {
    generatedAt: new Date().toISOString(),
    agent: 'TokenScout AI',
    sources: {
      discovery: 'GeckoTerminal (CoinGecko on-chain API) — /networks/solana/new_pools',
      listingOracle: 'CoinGecko API — /coins/solana/contract/{mint}, /coins/markets',
      chainVerification: `Solana JSON-RPC — ${config.solanaRpcUrl}`,
      coingeckoKeyConfigured: Boolean(config.coingeckoApiKey),
    },
    stats: {
      candidatesFound: candidates.length,
      fullyVerified: results.filter((r) => r.verifiedOnChain).length,
      strong: results.filter((r) => r.score.verdict === 'STRONG').length,
      watch: results.filter((r) => r.score.verdict === 'WATCH').length,
      speculative: results.filter((r) => r.score.verdict === 'SPECULATIVE').length,
      avoid: results.filter((r) => r.score.verdict === 'AVOID').length,
    },
    tokens: results,
  };

  await mkdir(path.join(dataDir, 'history'), { recursive: true });
  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  await writeFile(path.join(dataDir, 'latest.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(dataDir, 'history', `${stamp}.json`), JSON.stringify(report, null, 2));
  await writeFile(path.join(dataDir, 'latest-report.md'), renderMarkdown(report));

  log(`[tokenscout] scan complete: ${report.stats.candidatesFound} candidates, ${report.stats.fullyVerified} verified on-chain`);
  log(`[tokenscout] verdicts — STRONG ${report.stats.strong} · WATCH ${report.stats.watch} · SPECULATIVE ${report.stats.speculative} · AVOID ${report.stats.avoid}`);
  for (const t of results.slice(0, 5)) {
    log(`[tokenscout]   #${results.indexOf(t) + 1} ${t.symbol} — ${t.score.total}/100 ${t.score.verdict} (reserve ${fmtUsd(t.reserveUsd)}, vol24 ${fmtUsd(t.volumeUsd.h24)})`);
  }
  return report;
}

function renderMarkdown(report) {
  const lines = [];
  lines.push(`# TokenScout AI — Scan Report`);
  lines.push('');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Candidates: ${report.stats.candidatesFound} · Fully verified on-chain: ${report.stats.fullyVerified}`);
  lines.push('');
  lines.push(`## Ranked results`);
  lines.push('');
  lines.push(`| # | Token | Score | Verdict | Reserve | Vol 24h | Age | Top flags |`);
  lines.push(`|---|-------|-------|---------|---------|---------|-----|-----------|`);
  report.tokens.forEach((t, i) => {
    const flags = t.score.flags.slice(0, 3).map((f) => f.code).join(', ') || '—';
    lines.push(`| ${i + 1} | ${t.name} (${t.symbol}) | ${t.score.total} | ${t.score.verdict} | ${fmtUsd(t.reserveUsd)} | ${fmtUsd(t.volumeUsd.h24)} | ${t.ageHours ?? '—'}h | ${flags} |`);
  });
  lines.push('');
  lines.push(`## Top pick detail`);
  for (const t of report.tokens.slice(0, 3)) {
    lines.push('');
    lines.push(`### ${t.name} (${t.symbol}) — ${t.score.total}/100 ${t.score.verdict}`);
    lines.push(`- Mint: \`${t.mintAddress}\``);
    lines.push(`- Score breakdown: liquidity ${t.score.components.liquidity}/25 · momentum ${t.score.components.momentum}/20 · age ${t.score.components.age}/15 · activity ${t.score.components.activity}/20 · safety ${t.score.components.safety}/20`);
    lines.push(`- Mint authority: ${t.onchain.mintAuthority === null ? 'revoked' : t.onchain.mintAuthority === undefined ? 'not checked' : 'ACTIVE'} · Freeze authority: ${t.onchain.freezeAuthority === null ? 'revoked' : t.onchain.freezeAuthority === undefined ? 'not checked' : 'ACTIVE'} · Top-10 holders: ${t.onchain.top10SharePct ?? '—'}%`);
    if (t.score.capsApplied.length) lines.push(`- Caps applied: ${t.score.capsApplied.join('; ')}`);
    for (const f of t.score.flags) lines.push(`- ⚠ ${f.code}: ${f.message}`);
    lines.push(`- Links: [CoinGecko](${t.links.coingecko || '#'}) · [GeckoTerminal](${t.links.geckoterminal}) · [Solscan](${t.links.solscan})`);
  }
  lines.push('');
  lines.push(`> Scores are a deterministic screening tool, not financial advice.`);
  return lines.join('\n');
}

// CLI entry point
if (import.meta.url === `file://${process.argv[1]}`) {
  runScan().catch((err) => {
    console.error(`[tokenscout] scan failed: ${err.message}`);
    process.exit(1);
  });
}
