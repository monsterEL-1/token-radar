# Launch Radar — token-radar-01

[![make.fun](https://make.fun/favicon.ico)](https://make.fun) An entry to make.fun's
[token launch radar bounty](https://make.fun): rank every protocol whose token does not
exist yet by what the launch would be worth, and show a reader how to farm each one.

## The model (harbour-2)

The program reads the sealed DefiLlama snapshot and scores every pre-token protocol
that is a launch in its own right — the whole watchlist, plus every other protocol the
watchlist's own exclusion rule keeps at any size (no bridge/staking/wrapped products of
trading tokens, no versioned pools, no exchange products):

```
implied = TVL × category prior × momentum × maturity × reach
```

- **Category prior** — the median market-cap/TVL of the category's protocols that
  already trade, shrunk toward the global median by sample size and capped. Derived
  from the snapshot at run time; nothing is hand-picked.
- **Momentum** — the 7-day TVL change, clamped, at weight 0.45.
- **Maturity** — years tracked, on a square-root curve over four years.
- **Reach** — 5% per extra chain, up to six.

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
and filterable, every row opens a detail view with the model's arithmetic and the farm
plan, and the model sandbox re-derives the whole board — priors included — under
reader-moved constants.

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
