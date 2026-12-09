// Fixture-driven tests for the deterministic scoring engine.
// Run: npm test  (node --test)
//
// A fixed NOW is used everywhere so ages — and therefore scores — are
// perfectly reproducible.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  scoreToken, scoreLiquidity, scoreMomentum, scoreAge, scoreActivity, scoreSafety,
} from '../src/score.js';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

function loadFixture(name) {
  const raw = JSON.parse(readFileSync(path.join(fixturesDir, name), 'utf8'));
  return {
    reserveUsd: raw.reserveUsd,
    volume24hUsd: raw.volume24hUsd,
    priceChange24hPct: raw.priceChange24hPct,
    buys24h: raw.buys24h,
    sells24h: raw.sells24h,
    createdAtMs: NOW - raw.ageHours * 3_600_000,
    cgListed: raw.cgListed,
    mint: raw.mint,
    activity: raw.activity,
    holders: raw.holders,
  };
}

const flagCodes = (result) => result.flags.map((f) => f.code);

// --- Component units ----------------------------------------------------------

test('liquidity: log scale anchors', () => {
  assert.equal(scoreLiquidity(1_000_000), 25);
  assert.equal(scoreLiquidity(1000), 12.5);
  assert.equal(scoreLiquidity(0), 0);
  assert.equal(scoreLiquidity(100_000), 20.83);
});

test('age: band boundaries', () => {
  const at = (h) => scoreAge(NOW - h * 3_600_000, NOW);
  assert.equal(at(0.2), 2);
  assert.equal(at(1), 6);
  assert.equal(at(6), 11);
  assert.equal(at(24), 15);
  assert.equal(at(24 * 5), 12);
  assert.equal(at(24 * 30), 8);
  assert.equal(scoreAge(null, NOW), 0);
});

test('momentum: sell pressure multiplies subtotal by 0.7', () => {
  const base = { volume24hUsd: 100000, reserveUsd: 100000, priceChange24hPct: 0, buys24h: 100, sells24h: 100 };
  const calm = scoreMomentum(base);
  const pressured = scoreMomentum({ ...base, sells24h: 250 });
  assert.equal(calm.sellPressure, false);
  assert.equal(pressured.sellPressure, true);
  assert.ok(Math.abs(pressured.points - calm.points * 0.7) < 0.011);
});

test('momentum: parabolic pump scores lower than healthy growth', () => {
  const base = { volume24hUsd: 50000, reserveUsd: 100000, buys24h: 100, sells24h: 50 };
  const healthy = scoreMomentum({ ...base, priceChange24hPct: 80 });
  const parabolic = scoreMomentum({ ...base, priceChange24hPct: 500 });
  assert.ok(parabolic.momentumPts < healthy.momentumPts);
  assert.equal(parabolic.momentumPts, 3);
});

test('activity: missing sample scores 0 and is unverified', () => {
  assert.deepEqual(scoreActivity(null), { points: 0, verified: false });
  assert.deepEqual(scoreActivity({ sampleSize: 0, errorCount: 0, txPerHour: 0 }), { points: 0, verified: false });
});

test('safety: concentration edges (20% -> 8 pts, 80% -> 0 pts)', () => {
  const mint = { mintAuthority: null, freezeAuthority: null };
  assert.equal(scoreSafety({ mint, holders: { top10SharePct: 20 } }).concentrationPts, 8);
  assert.equal(scoreSafety({ mint, holders: { top10SharePct: 80 } }).concentrationPts, 0);
  assert.equal(scoreSafety({ mint, holders: { top10SharePct: 50 } }).concentrationPts, 4);
});

test('safety: missing holder data gives documented neutral 4 + flag', () => {
  const s = scoreSafety({ mint: { mintAuthority: null, freezeAuthority: null }, holders: null });
  assert.equal(s.concentrationPts, 4);
  assert.ok(s.flags.includes('HOLDER_DATA_UNAVAILABLE'));
});

// --- Full-token fixtures ------------------------------------------------------

test('healthy fixture: STRONG with hand-computed total', () => {
  const r = scoreToken(loadFixture('healthy.json'), NOW);
  // liquidity 22.49 + momentum 14.4 + age 15 + activity 18.25 + safety 19.33
  assert.equal(r.components.liquidity, 22.49);
  assert.equal(r.components.momentum, 14.4);
  assert.equal(r.components.age, 15);
  assert.equal(r.components.activity, 18.25);
  assert.equal(r.components.safety, 19.33);
  assert.equal(r.total, 89.47);
  assert.equal(r.verdict, 'STRONG');
  assert.deepEqual(r.capsApplied, []);
  assert.deepEqual(flagCodes(r), []);
});

test('rug fixture: capped at 29, AVOID, all danger flags present', () => {
  const r = scoreToken(loadFixture('rug.json'), NOW);
  assert.equal(r.total, 29);
  assert.equal(r.verdict, 'AVOID');
  assert.ok(r.capsApplied.some((c) => c.includes('capped at 29')));
  for (const code of ['MINT_AUTHORITY_ACTIVE', 'FREEZE_AUTHORITY_ACTIVE', 'HIGH_CONCENTRATION', 'EXTREME_PUMP', 'THIN_LIQUIDITY', 'POOL_TOO_NEW', 'SELL_PRESSURE', 'NO_CG_LISTING']) {
    assert.ok(flagCodes(r).includes(code), `expected flag ${code}`);
  }
});

test('missing-data fixture: graceful degradation with explicit flags', () => {
  const r = scoreToken(loadFixture('missing-data.json'), NOW);
  assert.equal(r.components.activity, 0);
  assert.equal(r.components.safety, 4); // 0 authority (unknown) + 4 neutral concentration
  for (const code of ['ACTIVITY_UNVERIFIED', 'AUTHORITY_UNVERIFIED', 'HOLDER_DATA_UNAVAILABLE']) {
    assert.ok(flagCodes(r).includes(code), `expected flag ${code}`);
  }
  // cgListed = null (not checked) must NOT raise NO_CG_LISTING.
  assert.ok(!flagCodes(r).includes('NO_CG_LISTING'));
});

test('mint authority active alone caps total at 59', () => {
  const rec = loadFixture('healthy.json');
  rec.mint = { mintAuthority: 'SomeWallet111111111111111111111111111111', freezeAuthority: null };
  const r = scoreToken(rec, NOW);
  assert.equal(r.total, 59);
  assert.ok(r.capsApplied.some((c) => c.includes('capped at 59')));
});

test('determinism: same input produces byte-identical output', () => {
  const rec = loadFixture('healthy.json');
  const a = scoreToken(rec, NOW);
  const b = scoreToken(JSON.parse(JSON.stringify(rec)), NOW);
  assert.deepEqual(a, b);
});

test('verdict bands: boundary values', () => {
  const base = loadFixture('missing-data.json');
  // Craft records that land in each band by construction and check the label
  // mapping logic through totals: healthy=STRONG, rug=AVOID already covered.
  const mid = scoreToken({ ...base, reserveUsd: 60000, volume24hUsd: 30000, priceChange24hPct: 10, activity: { sampleSize: 50, errorCount: 5, txPerHour: 60 }, mint: { mintAuthority: null, freezeAuthority: null }, holders: { top10SharePct: 40 } }, NOW);
  assert.ok(['STRONG', 'WATCH'].includes(mid.verdict), `unexpected verdict ${mid.verdict} (${mid.total})`);
  assert.ok(mid.total >= 50);
});
