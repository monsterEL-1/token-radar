# Token Radar v2 — comps groundwork (2026-12-04, read-only analysis of the sealed snapshot)

Source snapshot: `~/workspace/makefun/token-radar-01-kit/token-radar-01-kit/input/snapshot.json`
(as_of 2026-11-14, floor $50M, 758 protocols, watchlist 40/40 present)

## What the snapshot actually contains

- Traded (mcap_usd present): 129, of which **128 usable** — `autofinance` has
  mcap_usd = -1 (a missing-data sentinel, must be excluded, not treated as a value).
  The gap list's "≈92 comps" understates it; 128 is the real comps pool.
- Pre-token: 629. Traded protocols hold only 19.6% of total TVL.
- mcap/TVL across traded: median 0.205, mean 5.0, p10 0.013, p90 2.975 —
  extremely right-skewed (top: rain 400×, nexo 69×, bitway-earn 36×).
  Any fitting must be in **log space**; raw means are meaningless.

## Global log-log fit is weak — do not oversell a regression

- log(mcap) = 6.965 + 0.522·log(TVL), R² = 0.194, n = 128.
- 80/20 out-of-sample split (seed 7, n_test = 26): median |log error| 0.967
  (≈ ×2.63 factor), p90 4.65 (≈ ×105). A global regression alone is a poor pricer.
- Implication for v2: the defensible upgrade is **log-space category-median
  priors with shrinkage toward the global median** (which is close to what v1
  already does in raw space) + **honest out-of-sample error reported on the
  dashboard** (evidence bar / Checks page), not a global OLS presented as a model.
  Per-row signal provenance (which comps back this row's prior) is the visible win.

## Category medians vary ~8–16× — category is the signal

Log-median mcap/TVL, categories with ≥8 traded comps:
Lending 0.132 (n=15), Dexs 0.342 (n=11), Liquid Staking 0.041 (n=9),
Yield 0.191 (n=9), CEX 0.075 (n=9), RWA 0.275 (n=9), Canonical Bridge 0.643 (n=8).
(Bridge 0.557 n=6, Basis Trading 0.654 n=7 — below the ≥8 cut.)

## v2 build order (revised)

1. Comps module: log-space category medians + shrinkage, sentinel exclusion,
   out-of-sample error (same 80/20 protocol, fixed seed) computed at run time.
2. Evidence bar (first screen): coverage, comps n, median out-of-sample factor.
3. Model + Checks pages; farm mechanism-specific; spec-style title.
4. Re-run self-checks + re-screenshot; do NOT touch v1 behaviour until v2
   verifies (v1 board 198 rows is the submittable fallback).

## Status at time of writing

v1 intact at git commit 6e4a9ce, clean tree, last file change 2026-12-04 00:48 UTC.
No v2 code written yet. Deadline 2026-12-14 18:00 CST. Submission still blocked
on a GitHub login (gh installed, no account) — needed only at push time.

## v2 build status (2026-12-04 afternoon, updated in-session)

- harbour-3 model written in `lib/model.ts` (log-space category priors, sentinel
  exclusion, 80/20 held-out validation, P25–P75 bands, per-row signals, mechanism
  farm step). Single-peer categories now take the symmetric ×/÷1.6 band instead of
  a degenerate point band (47 rows were affected).
- Dashboard synced to harbour-3: `01-model.js` mirrors the TS model exactly
  (verified: 198/198 board rows identical, validation identical to the last bit);
  evidence bar, Model page (128-comp log-log scatter + validation table) and Checks
  page (40/40 watchlist verified) added; detail shows band + signals; sandbox also
  re-derives the held-out error; `?tier=&q=&sort=&row=` deep-links a filtered view.
- Self-check run 2026-12-04: 198 rows, watchlist 40/40, validation comps 128
  (train 102 / test 26), median factor ×3.71, global line ×2.97, R² 0.20, MAPE
  5486% (outlier-driven mean; median factor is the headline). Screenshots retaken
  from the v2 output at 1440×1000, all under the 512KB cap.
- Honest note: on this split the global line edges the category model on the
  median held-out comp. The dashboard says so on the Model page — the categories
  buy auditability (named peers + band), not a tighter point estimate.
- Remaining before submission: GitHub login (`gh auth login` or a token via secure
  entry) to create the public repo and push; final submission via the platform
  (10-submit quota, last one counts — do not burn early).
