# TokenScout AI

**An autonomous agent that scans brand-new Solana tokens, verifies them
on-chain, and ranks them with a fully deterministic scoring engine.**

Built for the **Long Tail — CoinGecko API Hackathon on Solana** (AI Agents
track). Market discovery and market features come from the **CoinGecko API**;
every candidate is then verified against live **Solana** chain state before it
is scored. No black box: every score ships with its component breakdown and
risk flags.

![Dashboard](docs/screenshot-dashboard.png)
*The live dashboard after a real scan (9 Dec 2026): 40 candidates discovered via the CoinGecko on-chain API, 12 fully verified on-chain.*

![Score detail](docs/screenshot-detail.png)
*Per-token detail: full component breakdown, on-chain authority evidence (mint & freeze authority revoked), and risk flags — every score explains itself.*

---

## The problem

Hundreds of tokens launch on Solana daily. Most are untradeable or dangerous:
no liquidity, mint authority still active, supply concentrated in a handful of
wallets, or a pool whose only trader is its creator. Checking one token by
hand means juggling an explorer, a charting site, and a market-data site —
minutes per token, long after the information edge is gone.

## What the agent does

```
DISCOVER → ENRICH → VERIFY (on-chain) → SCORE → RANK → REPORT
```

1. **Discover** — newest Solana pools from the CoinGecko on-chain API
   (GeckoTerminal `GET /networks/solana/new_pools`).
2. **Enrich** — price, FDV, reserve/liquidity, volume, transaction counts and
   price momentum from the same CoinGecko payloads.
3. **Cross-check** — each mint is resolved against the CoinGecko main API
   (`/coins/solana/contract/{mint}`) and, when listed, market cap / rank via
   `/coins/markets`.
4. **Verify on-chain** — via a public Solana JSON-RPC endpoint:
   - mint & freeze authority, true supply, decimals (`getAccountInfo`)
   - real pool activity: tx/hour and error rate (`getSignaturesForAddress`)
   - holder concentration: top-10 share of supply (`getTokenLargestAccounts`)
5. **Score** — a deterministic 0–100 formula (below). Same input → same
   score, always.
6. **Report** — ranked results in `data/latest.json`, a Markdown report, and
   the web dashboard with per-token "why this score" detail.

## Scoring (0–100, deterministic)

| Component | Weight | Source |
|---|---|---|
| Liquidity (log-scaled reserve) | 25 | CoinGecko API |
| Volume momentum (turnover + price momentum − sell pressure) | 20 | CoinGecko API |
| Pool age (fresh-but-survived band) | 15 | CoinGecko API |
| On-chain activity (tx/hour density + success ratio) | 20 | Solana RPC |
| Holder & authority safety (mint/freeze revoked, top-10 spread) | 20 | Solana RPC |

Hard caps keep the verdict honest: reserve < $1,000 caps the total at 29;
an active mint authority caps it at 59. Risk flags include
`MINT_AUTHORITY_ACTIVE`, `FREEZE_AUTHORITY_ACTIVE`, `HIGH_CONCENTRATION`,
`EXTREME_PUMP`, `THIN_LIQUIDITY`, `SELL_PRESSURE`, and explicit
data-availability flags (`ACTIVITY_UNVERIFIED`, `HOLDER_DATA_UNAVAILABLE`) —
missing data is flagged, never invented. Full formula: [`CONCEPT.md`](CONCEPT.md) §5.
Verdicts: **STRONG** ≥ 70 · **WATCH** 50–69 · **SPECULATIVE** 30–49 · **AVOID** < 30.

## Architecture

```
src/
  config.js     env-driven config (API key drop-in, RPC URL, rate limits)
  http.js       fetch with timeout + exponential backoff, rate limiter
  cache.js      file TTL cache (data/cache/) — politeness for public tiers
  coingecko.js  CoinGecko main API + GeckoTerminal adapters
  solana.js     Solana JSON-RPC adapter (graceful degradation on 429s)
  score.js      pure deterministic scoring engine (unit-tested)
  agent.js      scan orchestrator → data/latest.json + Markdown report
  server.js     zero-dependency static server for the dashboard
public/         dashboard (ranked table + per-token score breakdown)
test/           fixture-driven tests for the scoring engine
```

**Node.js, zero npm dependencies.**

## Run it

```bash
# 1. Run one live scan (writes data/latest.json + data/latest-report.md)
npm run scan

# 2. Serve the dashboard
npm run serve          # http://localhost:4173

# 3. Run the scoring-engine tests
npm test
```

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `COINGECKO_API_KEY` | *(empty = public tier)* | CoinGecko API key |
| `COINGECKO_KEY_TYPE` | `demo` | `demo` → `x-cg-demo-api-key`, `pro` → `x-cg-pro-api-key` |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | Solana RPC endpoint |
| `CG_MIN_INTERVAL_MS` | `6500` | Min spacing between CoinGecko calls (lower with a key) |
| `SCAN_VERIFY_TOP_N` | `12` | Tokens per scan fully verified on-chain |
| `SCAN_POOL_PAGES` | `2` | `new_pools` pages pulled per scan |
| `PORT` | `4173` | Dashboard port |

Adding an Analyst/Demo key later requires **no code change** — set the two
env vars and (optionally) lower `CG_MIN_INTERVAL_MS`.

## Honest limitations

- Public-tier rate limits cap full on-chain verification at the top 12
  candidates by reserve per scan; a key raises this.
- `getTokenLargestAccounts` is aggressively rate-limited on the free public
  RPC; when unavailable, concentration falls back to a documented neutral
  score plus a flag. A dedicated RPC endpoint removes this.
- Scores are a screening tool, **not financial advice**.

## License

MIT
