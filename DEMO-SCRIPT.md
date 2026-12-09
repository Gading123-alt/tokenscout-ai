# TokenScout AI — Demo Video Script (≤ 3 minutes)

**Format:** screen recording of the terminal + the live dashboard, voice-over
narration. Total runtime **3:00 (180 s)**. All footage is from a real scan —
no mock data. Numbers quoted below are from the live scan of 9 Dec 2026 in
`data/latest-report.md`; if the recording uses a fresher scan, update the
numbers to match what is on screen.

---

## Scene 1 — The problem (0:00–0:25 · 25 s)

**On screen:** GeckoTerminal's new-pools feed scrolling, dozens of tokens
minutes old; quick cuts of a token page with $0 liquidity.

**Narration:**
> "Hundreds of new tokens launch on Solana every single day."
> "Most of them are traps: no liquidity, a mint authority the creator still
> controls, or a supply concentrated in a few wallets."
> "Checking even one token by hand takes minutes across three different
> websites — and by then, the information edge is gone."

## Scene 2 — Meet the agent (0:25–0:50 · 25 s)

**On screen:** the pipeline diagram from the README
(`DISCOVER → ENRICH → VERIFY → SCORE → RANK → REPORT`), then the repo tree.

**Narration:**
> "TokenScout AI is an autonomous agent that does this screening for you."
> "It discovers new tokens through the CoinGecko API, verifies each one
> against live Solana chain data, and scores it with a fully deterministic
> formula — the same input always produces the same score."
> "No black box: every score ships with its breakdown and its risk flags."

## Scene 3 — A live scan (0:50–1:20 · 30 s)

**On screen:** terminal running `npm run scan`; log lines of pools being
fetched, mints being verified; the scan completes.

**Narration:**
> "Let's run it. Discovery comes from CoinGecko's on-chain API — the newest
> Solana pools from GeckoTerminal."
> "In this scan the agent found 40 candidates and fully verified the top 12
> on-chain: mint and freeze authority, real supply, pool transaction
> activity, and holder concentration, all read directly from Solana RPC."
> "Market features — liquidity, volume, momentum, pool age — come from
> CoinGecko. The chain only verifies; it never invents."

## Scene 4 — The ranked dashboard (1:20–1:45 · 25 s)

**On screen:** the dashboard (`npm run serve`), stats header, the ranked
table from rank 1 down to the AVOID zone.

**Narration:**
> "The results land in a dashboard: 40 tokens ranked, each with a score from
> zero to one hundred and a verdict — Strong, Watch, Speculative, or Avoid."
> "In this scan: one Strong, eleven Watch — and twenty-four Avoid. That
> distribution is the honest shape of the new-token market."

## Scene 5 — Why the winner won (1:45–2:15 · 30 s)

**On screen:** click rank 1 (Retail, 71.84, STRONG); the detail panel —
component bars, then zoom on "Mint authority: revoked ✓ / Freeze authority:
revoked ✓".

**Narration:**
> "Click any token and the score explains itself. The top token earned
> 71.84: strong liquidity and real on-chain activity — about ten thousand
> transactions per hour in the sampled window."
> "And here is the proof that matters most: the mint authority and the
> freeze authority are revoked, read from the mint account itself. The
> creator cannot print more supply, and cannot freeze your wallet."
> "Its flags are honest, too — the pool is brand new, and holder data hit a
> public-RPC limit, so that sub-score is a flagged neutral, never a guess."

## Scene 6 — Why the losers lose (2:15–2:40 · 25 s)

**On screen:** scroll to an AVOID row (e.g. PUXM, 26.85) and open its
detail; show the `THIN_LIQUIDITY` flag and the score cap.

**Narration:**
> "Now the other end. This token has four hundred dollars of reserve — in
> practice, untradeable."
> "A hard cap in the scoring engine limits any token under a thousand
> dollars of reserve to a maximum score of 29: Avoid, no matter how exciting
> its chart looks."
> "An active mint authority caps a token at 59 — a Strong verdict must be
> structurally safe, not just popular."

## Scene 7 — Deterministic, and closing (2:40–3:00 · 20 s)

**On screen:** `npm test` passing (13/13), the `data/history/` snapshots,
then the dashboard one last time.

**Narration:**
> "The scoring engine is unit-tested, including a determinism test: same
> input, same score, every time — and repeat scans build a history, so
> tokens are tracked as they age."
> "TokenScout AI: CoinGecko discovery, Solana verification, and a score you
> can audit line by line. Thank you."

---

## Production notes

- Record at 1080p; keep the terminal font large enough to read the scan log.
- If a fresh scan is recorded, re-check every number spoken against
  `data/latest-report.md` before publishing — the script's claims must match
  the screen.
- The demo must show a **real** scan and the **real** dashboard; do not
  stage or edit scores.
