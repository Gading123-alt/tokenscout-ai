// Deterministic scoring engine. Pure functions only: same input -> same
// output, always. The formula is documented in CONCEPT.md §5; this file is
// its executable twin. If the two ever disagree, the tests fail.
//
// Input record shape:
// {
//   reserveUsd, volume24hUsd, priceChange24hPct, buys24h, sells24h,
//   createdAtMs,               // pool creation time (epoch ms) or null
//   cgListed,                  // resolved on CoinGecko main API?
//   mint,                      // { mintAuthority, freezeAuthority } | null
//   activity,                  // { sampleSize, errorCount, txPerHour } | null
//   holders,                   // { top10SharePct } | null
// }

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const round2 = (x) => Math.round(x * 100) / 100;

// --- Component 1: Liquidity (0-25), log-scaled reserve ----------------------
export function scoreLiquidity(reserveUsd) {
  const r = Math.max(Number(reserveUsd) || 0, 1);
  return round2(25 * clamp01(Math.log10(r) / 6));
}

// --- Component 2: Volume momentum (0-20) ------------------------------------
export function scoreMomentum({ volume24hUsd, reserveUsd, priceChange24hPct, buys24h, sells24h }) {
  const reserve = Number(reserveUsd) || 0;
  const turnover = reserve > 0 ? (Number(volume24hUsd) || 0) / reserve : 0;
  const turnoverPts = 10 * clamp01(turnover);

  const p = Number(priceChange24hPct) || 0;
  let momentumPts;
  if (p <= -50) momentumPts = 0;
  else if (p < 0) momentumPts = 4 * ((p + 50) / 50);
  else if (p <= 100) momentumPts = 4 + 6 * (p / 100);
  else if (p <= 300) momentumPts = 10 - 4 * ((p - 100) / 200);
  else momentumPts = 3;

  let total = turnoverPts + momentumPts;
  const buys = Number(buys24h) || 0;
  const sells = Number(sells24h) || 0;
  const sellPressure = sells >= 20 && sells >= 2 * Math.max(buys, 1);
  if (sellPressure) total *= 0.7;
  return { points: round2(total), turnoverPts: round2(turnoverPts), momentumPts: round2(momentumPts), sellPressure };
}

// --- Component 3: Pool age (0-15), banded -----------------------------------
export function scoreAge(createdAtMs, nowMs) {
  if (!createdAtMs) return 0;
  const ageHours = (nowMs - createdAtMs) / 3_600_000;
  if (ageHours < 0) return 0;
  if (ageHours < 0.5) return 2;
  if (ageHours < 2) return 6;
  if (ageHours < 12) return 11;
  if (ageHours < 72) return 15;
  if (ageHours < 24 * 14) return 12;
  return 8;
}

// --- Component 4: On-chain activity (0-20) ----------------------------------
export function scoreActivity(activity) {
  if (!activity || !activity.sampleSize) return { points: 0, verified: false };
  const density = 12 * clamp01(Math.log10(Math.max(activity.txPerHour, 1)) / 3);
  const successRatio = (activity.sampleSize - activity.errorCount) / activity.sampleSize;
  const reliability = 8 * clamp01(successRatio);
  return { points: round2(density + reliability), verified: true, txPerHour: activity.txPerHour, successRatio };
}

// --- Component 5: Holder & authority safety (0-20) ---------------------------
export function scoreSafety({ mint, holders }) {
  const flags = [];
  let authorityPts = 0;
  let mintKnown = Boolean(mint);

  if (mintKnown) {
    if (mint.mintAuthority === null) authorityPts += 8;
    else flags.push('MINT_AUTHORITY_ACTIVE');
    if (mint.freezeAuthority === null) authorityPts += 4;
    else flags.push('FREEZE_AUTHORITY_ACTIVE');
  } else {
    flags.push('AUTHORITY_UNVERIFIED');
  }

  let concentrationPts;
  if (holders && Number.isFinite(holders.top10SharePct)) {
    const c = holders.top10SharePct;
    concentrationPts = round2(8 * clamp01((80 - c) / 60)); // 20% -> 8, 80% -> 0
    if (c > 50) flags.push('HIGH_CONCENTRATION');
  } else {
    concentrationPts = 4; // documented neutral fallback
    flags.push('HOLDER_DATA_UNAVAILABLE');
  }
  return { points: round2(authorityPts + concentrationPts), authorityPts, concentrationPts, flags, mintKnown };
}

// --- Full token score ---------------------------------------------------------
export function scoreToken(record, nowMs = Date.now()) {
  const flags = [];
  const addFlag = (code, severity, message) => flags.push({ code, severity, message });

  const liquidity = scoreLiquidity(record.reserveUsd);
  const momentum = scoreMomentum(record);
  const age = scoreAge(record.createdAtMs, nowMs);
  const activity = scoreActivity(record.activity);
  const safety = scoreSafety(record);

  if (momentum.sellPressure) addFlag('SELL_PRESSURE', 'medium', 'Sells are at least 2x buys in the last 24h.');
  if ((Number(record.priceChange24hPct) || 0) > 300) addFlag('EXTREME_PUMP', 'high', 'Price is up more than 300% in 24h — parabolic moves usually retrace violently.');
  if ((Number(record.reserveUsd) || 0) < 5000) addFlag('THIN_LIQUIDITY', 'high', 'Pool reserve is under $5,000 — exits will move the price heavily.');
  if (record.createdAtMs && (nowMs - record.createdAtMs) < 30 * 60 * 1000) addFlag('POOL_TOO_NEW', 'medium', 'Pool is younger than 30 minutes.');
  if (record.cgListed === false) addFlag('NO_CG_LISTING', 'low', 'Mint does not resolve to a CoinGecko-listed coin (yet).');
  if (!activity.verified) addFlag('ACTIVITY_UNVERIFIED', 'medium', 'On-chain activity sample unavailable — activity component scored 0.');
  if (activity.verified && activity.txPerHour < 10) addFlag('LOW_ACTIVITY', 'medium', 'Sampled on-chain activity is under 10 tx/hour.');

  for (const code of safety.flags) {
    if (code === 'MINT_AUTHORITY_ACTIVE') addFlag(code, 'high', 'Mint authority is still active — the creator can mint new supply at will.');
    else if (code === 'FREEZE_AUTHORITY_ACTIVE') addFlag(code, 'high', 'Freeze authority is still active — the creator can freeze token accounts.');
    else if (code === 'HIGH_CONCENTRATION') addFlag(code, 'high', 'Top 10 wallets hold more than 50% of supply.');
    else if (code === 'HOLDER_DATA_UNAVAILABLE') addFlag(code, 'low', 'Holder concentration could not be read (public RPC limit) — neutral score used.');
    else if (code === 'AUTHORITY_UNVERIFIED') addFlag(code, 'medium', 'Mint account could not be read — authority points scored 0.');
  }

  let total = round2(liquidity + momentum.points + age + activity.points + safety.points);
  const capsApplied = [];
  if ((Number(record.reserveUsd) || 0) < 1000) {
    if (total > 29) { total = 29; capsApplied.push('reserve < $1,000 → capped at 29'); }
  }
  if (record.mint && record.mint.mintAuthority !== null) {
    if (total > 59) { total = 59; capsApplied.push('mint authority active → capped at 59'); }
  }

  const verdict = total >= 70 ? 'STRONG' : total >= 50 ? 'WATCH' : total >= 30 ? 'SPECULATIVE' : 'AVOID';

  return {
    total,
    verdict,
    components: {
      liquidity,
      momentum: momentum.points,
      age,
      activity: activity.points,
      safety: safety.points,
    },
    detail: {
      turnoverPts: momentum.turnoverPts,
      priceMomentumPts: momentum.momentumPts,
      sellPressureApplied: momentum.sellPressure,
      authorityPts: safety.authorityPts,
      concentrationPts: safety.concentrationPts,
      txPerHour: activity.verified ? Math.round(activity.txPerHour * 100) / 100 : null,
      activitySuccessRatio: activity.verified ? Math.round(activity.successRatio * 1000) / 1000 : null,
    },
    capsApplied,
    flags,
  };
}
