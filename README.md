# Launch Radar — token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/monsterEL-1/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/monsterEL-1/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

[![make.fun](https://make.fun/favicon.ico)](https://make.fun) An entry to make.fun's
[token launch radar bounty](https://make.fun): rank every protocol whose token does not
exist yet by what the launch would be worth, and show a reader how to farm each one.

## The model (harbour-3)

The program reads the sealed DefiLlama snapshot and scores every pre-token protocol
that is a launch in its own right — the whole watchlist, plus every other protocol the
watchlist's own exclusion rule keeps at any size (no bridge/staking/wrapped products of
trading tokens, no versioned pools, no exchange products):

```
implied = TVL × category prior × momentum × maturity × reach
```

- **Category prior** — fitted in log space: the median log(market-cap/TVL) of the
  category's protocols that already trade, shrunk toward the global log-median by
  sample size and capped. A market cap of −1 in the sealed file is a missing-data
  sentinel and is excluded everywhere. Derived from the snapshot at run time;
  nothing is hand-picked.
- **Momentum** — the 7-day TVL change, clamped, at weight 0.45.
- **Maturity** — years tracked, on a square-root curve over four years.
- **Reach** — 5% per extra chain, up to six.
- **P25–P75 band** — every row carries its category's traded interquartile range,
  carried through the same adjustments (a symmetric ×/÷1.6 band where the category
  has fewer than two traded peers).
- **Validation** — a deterministic 80/20 hold-out of the traded comps is priced
  blind at run time; the dashboard's evidence bar and Model page print the measured
  error (median factor ×3.71, global line ×2.97, R² 0.20 on this snapshot) instead
  of a claim.

Farm plans are generated per category from the protocol's own record: a core action
with a capital figure scaled to its TVL, a weekly qualifying action, a hold window from
its age, a category-specific risk step, and a claim step. Protocols that already trade
are never ranked; the dashboard shows them apart as the market yardstick.

## Run it

Node 22.18+, standard library only, nothing to install:

```
node main.ts --input <snapshot.json> --output out
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the
output directory. Open `out/dashboard/index.html` in a browser: the board is sortable
and filterable, every row opens a detail view with the model's arithmetic, its P25–P75
band, its signal provenance and the farm plan, and the model sandbox re-derives the
whole board — priors and validation included — under reader-moved constants. The Model
page plots every traded comp against the global log-log line with the measured held-out
error, and the Checks page verifies all 40 watchlist protocols one by one.

## Layout

- `main.ts` — entry point: snapshot in, board + dashboard data + dossier out.
- `lib/model.ts` — the model: priors, scoring, coverage rule, farm plans, gate checks.
- `dashboard/` — the static page (no network, no framework): `01-model.js` is the
  model in the page for the sandbox, `02-app.js` renders and interacts,
  `index.html` and `style.css` are the harbour theme.
- `screenshots/` — the board, a detail view and a filtered view, taken from the
  program's own output.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored byte for byte.

MIT licensed (see `LICENSE`).
