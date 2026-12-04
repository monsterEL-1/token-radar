/* Launch Radar — the model, in the page (harbour-3).
 *
 * This file is the dashboard's half of the entry's model (lib/model.ts is the
 * program's half; the two are the same arithmetic in two languages). The model
 * sandbox on the page calls lrBuildBoard() below with reader-moved constants
 * and re-ranks the whole board live — priors and validation included, because
 * neither is a constant: both are derived from the snapshot itself, as follows.
 *
 *   implied = tvl x category_prior(log space) x momentum x maturity x reach
 *
 * category_prior — among the snapshot's usable comps (protocols that trade
 *   with a real market cap above zero; a cap of -1 is a missing-data sentinel
 *   and is excluded everywhere), each one's log(mcap/TVL). A category's prior
 *   is exp(median log ratio), shrunk toward the global log-median by sample
 *   size, (n*median_log + K*global_log) / (n+K), then capped to
 *   [prior_min, prior_max]. A category with no trading peer inherits the
 *   global median. Log space, because the market's ratios are violently
 *   skewed (median 0.205, mean 5.0): raw means are meaningless here.
 * validation — a deterministic 80/20 split of the comps by slug hash holds
 *   out one fifth; priors and the global log-log line are refitted on the
 *   training part only, and the held-out pricing error (median factor, MAPE)
 *   is what the evidence bar and the Model page print. The numbers on the
 *   page are the numbers the program measured, not numbers typed into it.
 * P25-P75 band — every row carries the interquartile range of its category's
 *   traded log-ratios, carried through the same adjustments, so a rank reads
 *   as an estimate with a spread, not a point of false precision. A category
 *   with no quartiles — or a single peer, whose quartiles collapse to a point —
 *   falls back to a symmetric x//÷1.6 band.
 * momentum — 1 + clamp(change_7d, floor, cap)/100 x weight: a week of TVL
 *   growth is evidence of demand, a week of shrinkage evidence against.
 * maturity — base + range x sqrt(min(age, days)/days): survival, with the
 *   first year counting most (the square root).
 * reach — 1 + per_chain x min(chains - 1, cap): each extra chain is another
 *   community a launch can be distributed to.
 *
 * The board ranks every pre-token protocol that is a launch in its own right:
 * the watchlist, plus every other protocol the watchlist's own exclusion rule
 * keeps at any size (not a bridge/staking/wrapped product of a trading token,
 * not a versioned pool, not an exchange product). Protocols that already
 * trade are never ranked; the page shows them apart, as the yardstick.
 */
'use strict';

function lrMedian(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function lrQuantile(sorted, q) {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/* The usable comps: protocols that trade with a real recorded market cap.
 * A cap of zero or below — the sealed file uses -1 — is a missing-data
 * sentinel, never a value, and is excluded from every fit and median. */
function lrUsableComps(protocols) {
  return protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

function lrLogRatios(protocols) {
  return lrUsableComps(protocols).map((p) => Math.log(p.mcap_usd / p.tvl_usd));
}

/* The whole market's median cap/TVL over the usable comps (raw space, for display). */
function lrGlobalMedianRatio(protocols) {
  const ratios = lrUsableComps(protocols).map((p) => p.mcap_usd / p.tvl_usd);
  return ratios.length === 0 ? 0 : lrMedian(ratios);
}

function lrCategoryPriors(protocols, model) {
  const allLogs = lrLogRatios(protocols).sort((a, b) => a - b);
  const globalLog = allLogs.length > 0 ? lrMedian(allLogs) : 0;
  const byCategory = new Map();
  for (const p of lrUsableComps(protocols)) {
    if (p.category === null) continue;
    if (!byCategory.has(p.category)) byCategory.set(p.category, []);
    byCategory.get(p.category).push(Math.log(p.mcap_usd / p.tvl_usd));
  }
  const priors = new Map();
  for (const [category, logs] of byCategory) {
    const sorted = [...logs].sort((a, b) => a - b);
    const medLog = lrMedian(sorted);
    const shrunkLog = (logs.length * medLog + model.prior_shrinkage * globalLog) / (logs.length + model.prior_shrinkage);
    priors.set(category, {
      category,
      peers: logs.length,
      median_ratio: Math.exp(medLog),
      prior: Math.min(model.prior_max, Math.max(model.prior_min, Math.exp(shrunkLog))),
      median_log: medLog,
      q25_ratio: Math.exp(lrQuantile(sorted, 0.25)),
      q75_ratio: Math.exp(lrQuantile(sorted, 0.75)),
    });
  }
  return { priors, global: lrGlobalMedianRatio(protocols) };
}

function lrPriorFor(p, priors, global, model) {
  if (p.category !== null) {
    const found = priors.get(p.category);
    if (found !== undefined) return found;
  }
  return {
    category: p.category ?? '(none named)',
    peers: 0,
    median_ratio: null,
    prior: Math.min(model.prior_max, Math.max(model.prior_min, global)),
    median_log: null,
    q25_ratio: null,
    q75_ratio: null,
  };
}

/* A deterministic 80/20 split key: the same slug always lands in the same
 * part, on every run and in the program's mirror. */
function lrInTestSplit(slug) {
  let h = 5381;
  for (let i = 0; i < slug.length; i++) h = ((h * 33) ^ slug.charCodeAt(i)) >>> 0;
  return h % 5 === 0;
}

/* The global log-log regression over a comps list: log(mcap) = intercept +
 * slope x log(TVL), with its R². */
function lrGlobalFit(comps) {
  const xs = comps.map((p) => Math.log(p.tvl_usd));
  const ys = comps.map((p) => Math.log(p.mcap_usd));
  const n = comps.length;
  if (n < 3) return { slope: 0, intercept: 0, r_squared: 0, n };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  const r2 = sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;
  return { slope, intercept, r_squared: r2, n };
}

/* The model marks its own homework: hold out the deterministic test split of
 * the comps, refit the priors and the global line on the training part only,
 * then price the held-out protocols both ways. */
function lrValidateModel(protocols, model) {
  const comps = lrUsableComps(protocols);
  const train = comps.filter((p) => !lrInTestSplit(p.slug));
  const test = comps.filter((p) => lrInTestSplit(p.slug));
  const trainPriors = lrCategoryPriors(train, model).priors;
  const trainGlobal = lrGlobalMedianRatio(train);
  const fit = lrGlobalFit(train);
  const catErrors = [];
  const catApe = [];
  const globErrors = [];
  for (const p of test) {
    const prior = lrPriorFor(p, trainPriors, trainGlobal, model).prior;
    const pred = p.tvl_usd * prior;
    catErrors.push(Math.abs(Math.log(pred / p.mcap_usd)));
    catApe.push(Math.abs(pred - p.mcap_usd) / p.mcap_usd);
    const gPred = Math.exp(fit.intercept + fit.slope * Math.log(p.tvl_usd));
    globErrors.push(Math.abs(Math.log(gPred / p.mcap_usd)));
  }
  return {
    comps: comps.length,
    train: train.length,
    test: test.length,
    median_factor: test.length > 0 ? Math.exp(lrMedian(catErrors)) : 0,
    mape_pct: test.length > 0 ? (catApe.reduce((a, b) => a + b, 0) / test.length) * 100 : 0,
    global_median_factor: test.length > 0 ? Math.exp(lrMedian(globErrors)) : 0,
    global_fit: fit,
  };
}

const LR_DAY_MS = 86400000;

function lrAgeDays(asOf, listedAt) {
  if (listedAt === null) return null;
  const a = Date.parse(asOf + 'T00:00:00Z');
  const b = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / LR_DAY_MS));
}

function lrScore(p, asOf, priors, global, model) {
  const age = lrAgeDays(asOf, p.listed_at);
  const priorInfo = lrPriorFor(p, priors, global, model);
  const rawGrowth = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const growthPct = Math.min(model.momentum_cap, Math.max(model.momentum_floor, rawGrowth));
  const momentumMult = 1 + (growthPct / 100) * model.momentum_weight;
  const ageForModel = age === null ? model.unknown_age_days : age;
  const maturityMult = model.maturity_base + model.maturity_range * Math.sqrt(Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days);
  const reachMult = 1 + model.reach_per_chain * Math.min(Math.max(p.chains.length - 1, 0), model.reach_chain_cap);
  const implied = Math.max(1, Math.round(p.tvl_usd * priorInfo.prior * momentumMult * maturityMult * reachMult));
  // The band: the category's interquartile log-ratio range, carried through the
  // same adjustments. With no quartiles, or with a single peer — whose quartiles
  // collapse to a point and would fake a precise band — a symmetric x//÷1.6 band.
  let impliedLow = Math.max(1, Math.round(implied / 1.6));
  let impliedHigh = Math.round(implied * 1.6);
  if (priorInfo.priorPeers >= 2 && priorInfo.q25_ratio !== null && priorInfo.q75_ratio !== null && priorInfo.median_ratio !== null && priorInfo.median_ratio > 0) {
    impliedLow = Math.max(1, Math.round(implied * (priorInfo.q25_ratio / priorInfo.median_ratio)));
    impliedHigh = Math.round(implied * (priorInfo.q75_ratio / priorInfo.median_ratio));
  }
  if (impliedLow > implied) impliedLow = implied;
  if (impliedHigh < implied) impliedHigh = implied;
  return { implied, impliedLow, impliedHigh, prior: priorInfo.prior, priorPeers: priorInfo.peers, growthPct, momentumMult, maturityMult, reachMult, age };
}

const LR_PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const LR_VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const LR_SELF_WRAPPED = /\b(wrapped|staked|staking)\b/i;
const LR_EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

function lrIsPreToken(p) {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

function lrIsOwnLaunch(p) {
  if (p.category !== null && LR_PRODUCT_CATEGORIES.has(p.category)) return false;
  if (LR_VERSIONED.test(p.name)) return false;
  if (LR_SELF_WRAPPED.test(p.name)) return false;
  if (LR_EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

/* Re-derive the whole ranked board from the raw protocols under `model`.
 * Returns rows in the submitted board's shape — {slug, rank,
 * implied_value_usd, implied_low_usd, implied_high_usd, category_prior,
 * prior_peers, growth_pct, momentum_multiplier, maturity_multiplier,
 * reach_multiplier, age_days} — so the page can swap them in for the
 * submitted rows. The farm plans and record fields stay with the submitted
 * rows and are joined back by slug. */
function lrBuildBoard(protocols, watchlist, asOf, model) {
  const { priors, global } = lrCategoryPriors(protocols, model);
  const watch = new Set(watchlist);
  const chosen = protocols.filter((p) => lrIsPreToken(p) && (watch.has(p.slug) || lrIsOwnLaunch(p)));
  const scored = chosen.map((p) => ({ p, s: lrScore(p, asOf, priors, global, model) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map(({ p, s }, i) => ({
    slug: p.slug,
    rank: i + 1,
    implied_value_usd: s.implied,
    implied_low_usd: s.impliedLow,
    implied_high_usd: s.impliedHigh,
    category_prior: s.prior,
    prior_peers: s.priorPeers,
    growth_pct: s.growthPct,
    momentum_multiplier: s.momentumMult,
    maturity_multiplier: s.maturityMult,
    reach_multiplier: s.reachMult,
    age_days: s.age,
  }));
}
