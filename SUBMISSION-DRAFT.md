# Superteam Earn — Submission Draft (Long Tail, AI Agents track)

*Paste-ready text. Fill in the two bracketed links before submitting.
Every claim below is implemented and verifiable in the repo.*

---

**Project name:** TokenScout AI

**Track:** AI Agents

**GitHub repo:** [TO FILL — public repo URL]

**Demo video (≤ 3 min):** [TO FILL — video URL; shot list in DEMO-SCRIPT.md]

## Summary (≤ 150 words)

TokenScout AI is an autonomous agent that screens brand-new Solana tokens so
users don't have to. It discovers the newest Solana pools through the
CoinGecko on-chain API (GeckoTerminal), enriches them with CoinGecko market
data, then verifies each candidate directly against Solana RPC: mint and
freeze authority, true supply, real pool activity, and holder concentration.
A deterministic 0–100 scoring engine ranks the tokens and explains every
score with a component breakdown and explicit risk flags — an active mint
authority caps a token at 59, and under $1,000 of reserve caps it at 29.
Results are published to a web dashboard and a Markdown report. In a live
scan on 9 Dec 2026, the agent screened 40 new tokens, fully verified 12
on-chain, and classified 24 of them as AVOID. Same input, same score,
every time — no black box.

*(Word count: 137.)*

## What it does

- **Discovers** new Solana tokens via the CoinGecko on-chain API
  (GeckoTerminal `new_pools` feed) — without CoinGecko there is no
  candidate list at all.
- **Cross-checks** each mint against the CoinGecko main API
  (`/coins/solana/contract/{mint}`, `/coins/markets`) for listing status
  and market context.
- **Verifies on-chain** via Solana JSON-RPC: mint/freeze authority and
  supply from the mint account (`getAccountInfo`), real pool activity and
  error rate (`getSignaturesForAddress`), top-10 holder concentration
  (`getTokenLargestAccounts`).
- **Scores deterministically** across five weighted components — liquidity
  (25), volume momentum (20), pool age (15), on-chain activity (20),
  holder & authority safety (20) — with hard caps and 11 documented risk
  flags. Missing data is flagged, never invented.
- **Reports** to a web dashboard (ranked table + per-token "why this
  score" detail panel), `data/latest.json`, and a Markdown report; repeat
  scans accumulate history snapshots.

## Proof it runs

- Live scan committed in the repo (`data/latest.json`,
  `data/latest-report.md`, `data/history/`): 40 candidates discovered,
  12 fully verified on-chain, verdicts 1 STRONG / 11 WATCH /
  4 SPECULATIVE / 24 AVOID.
- Scoring engine covered by fixture-driven tests (`node --test`, 13/13
  passing), including a determinism test and a rug-pattern fixture that
  must be capped at AVOID.

## Tech stack

- **Node.js (≥ 18), zero npm dependencies** — plain `fetch`, `node:http`,
  `node --test`.
- **CoinGecko API** — GeckoTerminal on-chain API for discovery and market
  features; CoinGecko main API as the listing oracle. API key is a pure
  env-var drop-in (`COINGECKO_API_KEY`, `COINGECKO_KEY_TYPE`) — no code
  change between public and Analyst tiers.
- **Solana JSON-RPC** (public endpoint by default, configurable via
  `SOLANA_RPC_URL`).
- Vanilla HTML/CSS/JS dashboard; file-TTL caching and rate-limit backoff
  keep the agent polite on public tiers.

## Honest limitations

- Public-tier rate limits cap full on-chain verification at the top 12
  candidates by reserve per scan; an Analyst key raises this.
- `getTokenLargestAccounts` is aggressively rate-limited on the free
  public RPC; when unavailable, concentration uses a documented neutral
  score plus a `HOLDER_DATA_UNAVAILABLE` flag. A dedicated RPC endpoint
  removes this limitation.
- Scores are a screening tool, not financial advice.
