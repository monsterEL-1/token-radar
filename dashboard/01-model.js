/* Launch Radar — the model, in the page.
 *
 * This file is the dashboard's half of the entry's model (lib/model.ts is the
 * program's half; the two are the same arithmetic in two languages). The model
 * sandbox on the page calls buildBoard() below with reader-moved constants and
 * re-ranks the whole board live — priors included, because the priors are not
 * constants: they are derived from the snapshot itself, as follows.
 *
 *   implied = tvl x category_prior x momentum x maturity x reach
 *
 * category_prior — among the snapshot's protocols that already trade, each
 *   one's market cap over its TVL; a category's prior is the median of that
 *   ratio inside the category, shrunk toward the whole-market median by the
 *   category's sample size, (n*median + K*global) / (n+K), and capped to
 *   [prior_min, prior_max]. A category with no trading peer inherits the
 *   global median. The snapshot grades itself; no number here is hand-picked.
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

function lrGlobalMedianRatio(protocols) {
  const ratios = protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0).map((p) => p.mcap_usd / p.tvl_usd);
  return ratios.length === 0 ? 0 : lrMedian(ratios);
}

function lrCategoryPriors(protocols, model) {
  const global = lrGlobalMedianRatio(protocols);
  const byCategory = new Map();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0 || p.category === null) continue;
    if (!byCategory.has(p.category)) byCategory.set(p.category, []);
    byCategory.get(p.category).push(p.mcap_usd / p.tvl_usd);
  }
  const priors = new Map();
  for (const [category, ratios] of byCategory) {
    const med = lrMedian(ratios);
    const shrunk = (ratios.length * med + model.prior_shrinkage * global) / (ratios.length + model.prior_shrinkage);
    priors.set(category, {
      category,
      peers: ratios.length,
      median_ratio: med,
      prior: Math.min(model.prior_max, Math.max(model.prior_min, shrunk)),
    });
  }
  return { priors, global };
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
  let priorInfo = p.category !== null ? priors.get(p.category) : undefined;
  if (priorInfo === undefined) {
    priorInfo = { peers: 0, prior: Math.min(model.prior_max, Math.max(model.prior_min, global)) };
  }
  const rawGrowth = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const growthPct = Math.min(model.momentum_cap, Math.max(model.momentum_floor, rawGrowth));
  const momentumMult = 1 + (growthPct / 100) * model.momentum_weight;
  const ageForModel = age === null ? model.unknown_age_days : age;
  const maturityMult = model.maturity_base + model.maturity_range * Math.sqrt(Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days);
  const reachMult = 1 + model.reach_per_chain * Math.min(Math.max(p.chains.length - 1, 0), model.reach_chain_cap);
  const implied = Math.max(1, Math.round(p.tvl_usd * priorInfo.prior * momentumMult * maturityMult * reachMult));
  return { implied, prior: priorInfo.prior, priorPeers: priorInfo.peers, growthPct, momentumMult, maturityMult, reachMult, age };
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
 * Returns rows of {slug, rank, implied, prior, priorPeers, growthPct,
 * momentumMult, maturityMult, reachMult, age} — the farm plans and record
 * fields stay with the submitted rows and are joined back by slug. */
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
    prior: s.prior,
    prior_peers: s.priorPeers,
    growth_pct: s.growthPct,
    momentum_multiplier: s.momentumMult,
    maturity_multiplier: s.maturityMult,
    reach_multiplier: s.reachMult,
    age_days: s.age,
  }));
}
