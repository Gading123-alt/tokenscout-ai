# TokenScout AI — Concept

**Hackathon:** Long Tail — CoinGecko API Hackathon on Solana (Superteam × CoinGecko)
**Track:** AI Agents
**Build window:** 1–15 Dec 2026 · **Submission deadline:** Wed 16 Dec 2026, 06:59 WIB
**Prizes (track):** 1st $3,000 / 2nd $2,000 / 3rd $1,250 USDC

---

## 1. Problem

Hundreds of new tokens launch on Solana every day. Almost all of them are
untradeable noise: zero liquidity, mint authority still active (the creator can
print more supply at will), one wallet holding 90% of the supply, or a pool
that saw exactly one transaction — the creator's own. Manually checking each
new token across an explorer, a charting site, and a market-data site takes
minutes per token, so by the time a human finishes, the information edge is
gone.

## 2. Product

**TokenScout AI** is an autonomous agent that continuously scans for *new*
Solana tokens, verifies each one against live on-chain data, scores it with a
fully deterministic, documented formula, and publishes a ranked, actionable
report to a web dashboard. Every score ships with its full breakdown and risk
flags, so a user can see *why* a token ranked where it did — no black box, no
LLM vibes.

The agent loop:

```
DISCOVER → ENRICH → VERIFY (on-chain) → SCORE → RANK → REPORT
```

1. **Discover** — pull the newest Solana liquidity pools from the CoinGecko
   on-chain API (GeckoTerminal).
2. **Enrich** — market data for each candidate (price, FDV, volume, reserve,
   transaction counts, price momentum) from the same CoinGecko API response.
3. **Cross-check** — resolve each mint against the CoinGecko main API
   (`/coins/solana/contract/{mint}`) to learn whether CoinGecko lists the
   token, and pull market-cap/rank via `/coins/markets` when listed.
4. **Verify on-chain** — query a public Solana RPC directly: mint authority,
   freeze authority, true supply and decimals from the mint account; recent
   transaction activity on the pool account; largest holder accounts for
   concentration.
5. **Score** — deterministic formula (Section 5). Same input → same score,
   always. Every component and flag is stored with the result.
6. **Report** — ranked JSON + Markdown report + web dashboard with per-token
   detail and "why this score" breakdowns.

## 3. Why CoinGecko API is the core, not a garnish

- **Discovery is a CoinGecko API call.** Without the GeckoTerminal
  `new_pools` feed there is no candidate list at all.
- **All market features of the score** (reserve/liquidity, volume, momentum,
  transaction counts, pool age) come from CoinGecko API payloads.
- **The CoinGecko main API is the listing oracle**: contract lookup and
  market data decide the `NO_CG_LISTING` flag and the market-cap context.
- The Solana RPC layer only *verifies* what CoinGecko surfaced — it cannot
  discover anything on its own in this design.

### API key strategy (adapter design)

The CoinGecko adapter reads configuration from the environment only:

| Env var | Meaning |
|---|---|
| `COINGECKO_API_KEY` | API key (empty = public tier) |
| `COINGECKO_KEY_TYPE` | `demo` → header `x-cg-demo-api-key`; `pro` → `x-cg-pro-api-key` |
| `COINGECKO_BASE_URL` | default `https://api.coingecko.com/api/v3` |
| `GECKOTERMINAL_BASE_URL` | default `https://api.geckoterminal.com/api/v2` |

Swapping in the Analyst key later = setting two env vars. **No code change.**

Verified live during research (9 Dec 2026):

- `GET api.coingecko.com/api/v3/ping` — OK on public tier.
- `GET /coins/solana/contract/{mint}` — OK on public tier (returns coin id,
  platforms).
- `GET /coins/markets?ids=…` — OK on public tier.
- `GET /coins/list/new` — **PRO-only** (error 10005). Deliberately *not* used;
  discovery uses GeckoTerminal instead, which is free-tier friendly.
- GeckoTerminal `GET /networks/solana/new_pools` — OK, rich payload (pool
  address, base/quote tokens, `pool_created_at`, `reserve_in_usd`,
  `volume_usd`, `transactions`, `price_change_percentage`).

## 4. Solana integration (public RPC)

Default endpoint `https://api.mainnet-beta.solana.com` (override with
`SOLANA_RPC_URL`). Methods used:

| Method | Used for |
|---|---|
| `getAccountInfo` (jsonParsed) on the mint | mintAuthority, freezeAuthority, supply, decimals |
| `getTokenSupply` | cross-check of supply from the mint account |
| `getSignaturesForAddress` on the pool (limit 100) | real swap activity: count, error rate, time span → tx/hour |
| `getTokenLargestAccounts` on the mint | top-10 holder concentration vs supply (best-effort: public RPC rate-limits this method; the score degrades gracefully and flags it) |

This is meaningful integration: two of the five score components and the two
most dangerous risk flags (active mint/freeze authority) come **only** from
on-chain reads. A token can look great in market data and still be capped by
the chain data.

## 5. Scoring formula (deterministic, 0–100)

All components are pure functions of the fetched data. No randomness, no
model inference. Weights:

| # | Component | Weight | Source |
|---|---|---|---|
| 1 | Liquidity | 25 | CoinGecko (reserve USD) |
| 2 | Volume momentum | 20 | CoinGecko (volume, price change, buy/sell) |
| 3 | Pool age | 15 | CoinGecko (`pool_created_at`) |
| 4 | On-chain activity | 20 | Solana RPC (pool signatures) |
| 5 | Holder & authority safety | 20 | Solana RPC (mint + largest accounts) |

### 5.1 Liquidity (0–25)

Log-scaled reserve: `25 × clamp01( log10(max(reserve,1)) / 6 )`
→ $1k ≈ 12.5, $100k ≈ 20.8, ≥ $1M = 25. Log scale because the difference
between $1k and $10k matters far more than between $1M and $10M.

### 5.2 Volume momentum (0–20)

- Turnover (0–10): `10 × clamp01( volume24h / reserve )` — a pool turning over
  its full reserve in 24h maxes this out.
- Momentum (0–10): from 24h price change `p` (%):
  `p ≤ −50 → 0`; `−50 < p < 0` → linear 0→4; `0 ≤ p ≤ 100` → linear 4→10;
  `100 < p ≤ 300` → linear 10→6 (overheating); `p > 300` → 3 (parabolic =
  dangerous, not good).
- Buy pressure modifier: if sells ≥ 2× buys in 24h, momentum subtotal is
  multiplied by 0.7 (documented, deterministic).

### 5.3 Pool age (0–15)

Fresh-but-not-instant is the long-tail sweet spot:

| Age | Points |
|---|---|
| < 0.5 h | 2 (unproven, creator-only flow likely) |
| 0.5–2 h | 6 |
| 2–12 h | 11 |
| 12–72 h | 15 (survived the first rug window, still early) |
| 72 h–14 d | 12 |
| > 14 d | 8 (no longer "new") |

### 5.4 On-chain activity (0–20)

From up to 100 most recent pool signatures:

- Density (0–12): estimated tx/hour over the sampled span, log-scaled:
  `12 × clamp01( log10(max(txPerHour,1)) / 3 )` → ≥1000 tx/h maxes out.
- Reliability (0–8): `8 × (successful / total)` in the sample.
- If the RPC sample is unavailable: component = 0 and flag
  `ACTIVITY_UNVERIFIED` (we never invent activity).

### 5.5 Holder & authority safety (0–20)

- Mint authority revoked (`mintAuthority = null`): **+8**, else +0 and flag
  `MINT_AUTHORITY_ACTIVE` (creator can inflate supply).
- Freeze authority revoked: **+4**, else flag `FREEZE_AUTHORITY_ACTIVE`
  (creator can freeze your wallet).
- Concentration (0–8) from top-10 largest accounts' share `c` of supply:
  `c ≤ 20% → 8`, linear down to `c ≥ 80% → 0`. If largest-accounts data is
  unavailable (public RPC 429): neutral **4** + flag
  `HOLDER_DATA_UNAVAILABLE`.
- If the mint account itself cannot be read: authority subtotal = **0**
  (unknown is never treated as safe) + flag `AUTHORITY_UNVERIFIED`.

### 5.6 Hard caps & flags

- Reserve < $1,000 → total score capped at **29** (untradeable in practice),
  flag `THIN_LIQUIDITY` (< $5,000 → flag only).
- Mint authority active → total capped at **59** (a STRONG verdict must be
  structurally safe).
- Flags (all shown on the dashboard): `MINT_AUTHORITY_ACTIVE`,
  `FREEZE_AUTHORITY_ACTIVE`, `THIN_LIQUIDITY`, `EXTREME_PUMP` (24h > +300%),
  `HIGH_CONCENTRATION` (top-10 > 50%), `SELL_PRESSURE` (sells ≥ 2× buys),
  `POOL_TOO_NEW` (< 30 min), `NO_CG_LISTING`, `ACTIVITY_UNVERIFIED`,
  `HOLDER_DATA_UNAVAILABLE`, `LOW_ACTIVITY` (< 10 tx/h sampled).

### 5.7 Verdict bands

| Score | Verdict |
|---|---|
| 70–100 | **STRONG** — passes structure + traction checks |
| 50–69 | **WATCH** — interesting, something unproven |
| 30–49 | **SPECULATIVE** — real risks present |
| 0–29 | **AVOID** — structurally broken or untradeable |

## 6. Politeness & rate limits

- File cache (`data/cache/`) with per-endpoint TTLs: contract lookups 24 h,
  markets 5 min, new pools 60 s, mint info 10 min, largest accounts 10 min.
- Minimum interval between CoinGecko calls (default 6.5 s public tier,
  configurable via `CG_MIN_INTERVAL_MS`; lower it when a key is configured).
- Exponential backoff on HTTP 429/5xx (max 3 attempts), both APIs and RPC.
- Solana calls are sequential with a small delay; `getTokenLargestAccounts`
  failures never fail the scan.

## 7. Deliverables in this repo

- `src/` — adapters (CoinGecko, GeckoTerminal, Solana RPC), scoring engine,
  agent orchestrator, static dashboard server. **Node.js, zero npm deps.**
- `public/` — dashboard (ranked table, per-token detail, score reasons).
- `test/` — fixture-driven tests for the scoring engine (`node --test`).
- `data/latest.json` — output of a real live scan (proof it runs).
- `README.md` — judge-facing documentation.

## 8. Honest limitations

- Public-tier rate limits cap how many tokens per scan can be fully verified
  on-chain (default: top 12 by reserve). The Analyst key raises this.
- `getTokenLargestAccounts` on the free public RPC is aggressively
  rate-limited; concentration sometimes falls back to the neutral score +
  flag. A dedicated RPC endpoint removes this.
- Scores are a screening tool, not financial advice; the dashboard says so.
