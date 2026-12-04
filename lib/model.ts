// Launch Radar model "harbour-2": one sealed snapshot in, one ranked board out.
//
// What the board is. Every protocol in the snapshot that records no token is a
// candidate launch. The board ranks the candidates that are launches in their
// own right: the snapshot's watchlist (TVL at or above the floor) plus every
// other pre-token protocol the watchlist's own exclusion rule would keep at any
// size — not a bridge, canonical bridge, liquid staking/restaking product, a
// restaked-BTC wrapper or an exchange; not a versioned pool of another protocol;
// not a name that calls itself wrapped, staked or staking, and not a name that
// opens with an exchange's name. Those products ride on a token that already
// trades, so their "launch" is someone else's. Everything the rule keeps is
// ranked, at any TVL: the floor is where the house started reading, not where
// this radar stops. Protocols that already trade are never ranked; they are
// carried separately as the market's own yardstick.
//
// What a rank claims. implied_value_usd is what the protocol's token would be
// worth if it launched at the snapshot's record and the market priced it the
// way it prices comparable protocols that already trade:
//
//   implied = tvl x category_prior x momentum x maturity x reach
//
// - category_prior: the snapshot grades itself. Among the protocols that DO
//   trade, take each one's market cap over its TVL; a category's prior is the
//   median of that ratio inside the category, shrunk toward the whole-market
//   median by the category's sample size (prior = (n*median + K*global) /
//   (n+K), K = PRIOR_SHRINKAGE). A category with no trading peer inherits the
//   global median. The prior is capped to [PRIOR_MIN, PRIOR_MAX] so one hot
//   category cannot dominate the board. Nothing is hand-picked: rerun the
//   program on another snapshot and the priors move with the data.
// - momentum: 1 + clamp(change_7d, FLOOR, CAP)/100 x MOMENTUM_WEIGHT. A week of
//   TVL growth is evidence of demand; a week of shrinkage is evidence against.
//   Missing change reads as 0.
// - maturity: 0.62 + 0.38 x sqrt(min(age_days, MATURITY_DAYS)/MATURITY_DAYS).
//   A protocol tracked for years has survived to launch; a week-old one has
//   not yet. The square root makes the first year count most. An unlisted age
//   reads as UNKNOWN_AGE_DAYS.
// - reach: 1 + REACH_PER_CHAIN x min(chains - 1, REACH_CHAIN_CAP). Each extra
//   chain is another community a launch can be distributed to.
//
// Every constant is stated in the dashboard, and the dashboard's sandbox
// re-derives the whole board — priors included — when a reader moves them.
// No protocol name is ever special-cased: one function scores every row, and
// the sort is implied value descending, slug ascending on ties, so two runs
// on the same snapshot agree to the byte.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  prior_shrinkage: number;
  prior_min: number;
  prior_max: number;
  momentum_weight: number;
  momentum_floor: number;
  momentum_cap: number;
  maturity_base: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_chain_cap: number;
}

export const MODEL: ModelConstants = {
  prior_shrinkage: 8,
  prior_min: 0.04,
  prior_max: 0.6,
  momentum_weight: 0.45,
  momentum_floor: -50,
  momentum_cap: 100,
  maturity_base: 0.62,
  maturity_range: 0.38,
  maturity_days: 1460,
  unknown_age_days: 270,
  reach_per_chain: 0.05,
  reach_chain_cap: 6,
};

/** The model's version label: the dashboard names it and the board rows quote it. */
export const MODEL_VERSION = 'harbour-2';

/** How many live-token protocols the dashboard carries as the market yardstick, by market cap. */
export const LIVE_ROWS = 24;

// ------------------------------------------------------------------ priors

/** One category's trading evidence: how many peers trade, and their median cap/TVL. */
export interface CategoryPrior {
  category: string;
  peers: number;
  median_ratio: number | null;
  prior: number;
}

/** The whole market's median cap/TVL over the protocols that trade. */
export function globalMedianRatio(protocols: SnapshotProtocol[]): number {
  const ratios = protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .map((p) => p.mcap_usd! / p.tvl_usd)
    .sort((a, b) => a - b);
  if (ratios.length === 0) return 0;
  const mid = Math.floor(ratios.length / 2);
  return ratios.length % 2 === 1 ? ratios[mid]! : (ratios[mid - 1]! + ratios[mid]!) / 2;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Every category's prior, derived from the snapshot itself: the median cap/TVL
 * of the category's trading protocols, shrunk toward the global median by
 * sample size, then capped. Categories with no trading peer get the (capped)
 * global median and say so with peers = 0.
 */
export function categoryPriors(protocols: SnapshotProtocol[], model: ModelConstants): Map<string, CategoryPrior> {
  const global = globalMedianRatio(protocols);
  const byCategory = new Map<string, number[]>();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0 || p.category === null) continue;
    const list = byCategory.get(p.category) ?? [];
    list.push(p.mcap_usd / p.tvl_usd);
    byCategory.set(p.category, list);
  }
  const priors = new Map<string, CategoryPrior>();
  for (const [category, ratios] of byCategory) {
    const med = median(ratios);
    const shrunk = (ratios.length * med + model.prior_shrinkage * global) / (ratios.length + model.prior_shrinkage);
    priors.set(category, {
      category,
      peers: ratios.length,
      median_ratio: med,
      prior: Math.min(model.prior_max, Math.max(model.prior_min, shrunk)),
    });
  }
  return priors;
}

/** The prior one protocol gets: its category's, or the global fallback when the category never trades. */
export function priorFor(p: SnapshotProtocol, priors: Map<string, CategoryPrior>, global: number, model: ModelConstants): CategoryPrior {
  if (p.category !== null) {
    const found = priors.get(p.category);
    if (found !== undefined) return found;
  }
  return {
    category: p.category ?? '(none named)',
    peers: 0,
    median_ratio: null,
    prior: Math.min(model.prior_max, Math.max(model.prior_min, global)),
  };
}

// ------------------------------------------------------------------ scoring

const DAY_MS = 86_400_000;

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The four factors and the implied value one protocol gets under `model`. */
export interface Score {
  implied: number;
  prior: number;
  priorPeers: number;
  momentumMult: number;
  growthPct: number;
  maturityMult: number;
  reachMult: number;
  age: number | null;
}

export function scoreProtocol(p: SnapshotProtocol, asOf: string, priors: Map<string, CategoryPrior>, global: number, model: ModelConstants): Score {
  const age = ageDays(asOf, p.listed_at);
  const priorInfo = priorFor(p, priors, global, model);
  const rawGrowth = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const growthPct = Math.min(model.momentum_cap, Math.max(model.momentum_floor, rawGrowth));
  const momentumMult = 1 + (growthPct / 100) * model.momentum_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_base + model.maturity_range * Math.sqrt(Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days);
  const reachMult = 1 + model.reach_per_chain * Math.min(Math.max(p.chains.length - 1, 0), model.reach_chain_cap);
  const implied = Math.max(1, Math.round(p.tvl_usd * priorInfo.prior * momentumMult * maturityMult * reachMult));
  return { implied, prior: priorInfo.prior, priorPeers: priorInfo.peers, momentumMult, growthPct, maturityMult, reachMult, age };
}

// ------------------------------------------------------------------ the board

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories that are a product of a token that already trades, per the watchlist's own rule. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name that calls itself a wrapped or staked product, whole word, any case. */
const SELF_WRAPPED = /\b(wrapped|staked|staking)\b/i;

/** Names that open with an exchange's name: the exchange's own product, not a launch of its own. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Whether a pre-token protocol is a launch in its own right — the watchlist's
 * exclusion rule, applied at every size, not only above the floor.
 */
export function isOwnLaunch(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (SELF_WRAPPED.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  tier: 'watchlist' | 'early';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    version: string;
    category_prior: number;
    prior_peers: number;
    growth_pct: number;
    momentum_multiplier: number;
    maturity_multiplier: number;
    reach_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The board: every watchlist slug, plus every other own-launch pre-token protocol, ranked by implied value. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const priors = categoryPriors(snapshot.protocols, model);
  const global = globalMedianRatio(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => isPreToken(p) && (watch.has(p.slug) || isOwnLaunch(p)));
  const scored = chosen.map((p) => ({ p, s: scoreProtocol(p, snapshot.as_of, priors, global, model) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    tier: watch.has(p.slug) ? 'watchlist' : 'early',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      version: MODEL_VERSION,
      category_prior: round4(s.prior),
      prior_peers: s.priorPeers,
      growth_pct: s.growthPct,
      momentum_multiplier: round4(s.momentumMult),
      maturity_multiplier: round4(s.maturityMult),
      reach_multiplier: round4(s.reachMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(p, s.age).map(stepText),
  }));
}

// ------------------------------------------------------------------ farm plans

/** A farm step before it is flattened: the action, what it costs, how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and re-check the protocol's own page weekly.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 300;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 250_000_000) return 120;
  if (p.tvl_usd >= 50_000_000) return 80;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  if (age < 730) return 30;
  return 21;
}

/** The category key the farm plan branches on. */
function planKind(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') && !c.includes('uncollateral')) return 'lending';
  if (c.includes('cdp')) return 'cdp';
  if (c.includes('dex')) return 'dex';
  if (c.includes('derivative') || c.includes('perpetual')) return 'derivatives';
  if (c.includes('yield aggregator')) return 'aggregator';
  if (c.includes('curator') || c.includes('allocator')) return 'curator';
  if (c.includes('rwa')) return 'rwa';
  if (c.includes('basis')) return 'basis';
  if (c.includes('chain')) return 'chain';
  if (c.includes('prediction')) return 'prediction';
  if (c.includes('insurance')) return 'insurance';
  if (c.includes('staking') || c.includes('restak') || c.includes('staking pool')) return 'staking';
  if (c.includes('yield') || c.includes('farm') || c.includes('liquidity')) return 'yield';
  return 'generic';
}

/** The plan's core actions (steps 2 and 3) for a category, with its own numbers. */
function coreActions(kind: string, p: SnapshotProtocol, capital: number, chain: string): [string, string] {
  const name = p.name;
  switch (kind) {
    case 'lending':
      return [
        `Supply $${capital} of USDC to ${name} on ${chain}; lending markets count supplied balances in nearly every points program.`,
        `Borrow about 40% against the position (roughly $${Math.round(capital * 0.4)}) and re-supply it once, keeping the health factor above 1.6 so a normal price swing cannot liquidate you.`,
      ];
    case 'cdp':
      return [
        `Deposit $${capital} of collateral into a ${name} vault on ${chain} and mint about 35% of its value as the protocol's stablecoin.`,
        `Hold the minted stablecoin in your wallet or supply it back to ${name}'s stability pool; an open CDP with minted debt is the activity a launch snapshot can see.`,
      ];
    case 'dex':
      return [
        `Provide $${capital} split evenly between the two sides of ${name}'s busiest stable or blue-chip pool on ${chain}.`,
        `Make two small swaps a week through ${name}'s own interface (about $25 each way) so the wallet shows trading volume as well as liquidity.`,
      ];
    case 'derivatives':
      return [
        `Deposit $${capital} of USDC as margin on ${name} and open one small position (no more than 2x) that you can hold for weeks.`,
        `Place one limit order a week and let it fill or expire; resting orders are the activity derivatives venues usually count, not market-order churn.`,
      ];
    case 'aggregator':
      return [
        `Deposit $${capital} into ${name}'s main USDC or ETH vault on ${chain} and keep the vault shares in the same wallet.`,
        `Once a month, move about a quarter of the position to a second ${name} vault; two vaults held at once reads as a real user, not a one-off deposit.`,
      ];
    case 'curator':
      return [
        `Allocate $${capital} across two of ${name}'s curated vaults on ${chain} instead of one, so the wallet appears in more than one vault's holder set.`,
        `Rebalance once a month between the two vaults and leave a small residual (about $10) in each, so neither position ever reads as fully exited.`,
      ];
    case 'rwa':
      return [
        `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} after completing whatever onboarding the app requires, and hold the asset in the farming wallet.`,
        `Keep the position untouched through at least two monthly distributions; RWA programs reward holding duration, and early redemptions usually forfeit it.`,
      ];
    case 'basis':
      return [
        `Deposit $${capital} of USDC into ${name} on ${chain} to mint its basis-trade asset, and hold the minted asset rather than selling it on.`,
        `Leave the position through a full funding cycle (about a month); basis strategies accrue their points-like rewards to holders at cycle snapshots.`,
      ];
    case 'chain':
      return [
        `Bridge $${capital} of USDC to ${p.chains[0] ?? 'the chain'} using the bridge ${name} itself points to, and keep the funds on the chain.`,
        `Use two native apps on the chain each week (a swap and a lend, about $25 each); a new chain counts active addresses, not bridged balances alone.`,
      ];
    case 'prediction':
      return [
        `Fund $${capital} and take one position in ${name}'s most liquid market, sized so losing it costs no more than $${Math.round(capital * 0.2)}.`,
        `Trade in at least three separate weeks rather than one session; prediction venues weight returning accounts over single-day volume.`,
      ];
    case 'insurance':
      return [
        `Buy $${capital} of cover from ${name} on ${chain} for a protocol you actually use, with a term of at least 60 days.`,
        `Alternatively stake about half that amount into ${name}'s underwriting pool; underwriters are the smaller set, and smaller sets are what launches usually reward.`,
      ];
    case 'staking':
      return [
        `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token in the same wallet.`,
        `Do not unstake before the hold window ends; staking receipts are usually snapshotted repeatedly, and a wallet that left early reads as a passer-by.`,
      ];
    case 'yield':
      return [
        `Deposit $${capital} into ${name}'s main pool or vault on ${chain} and keep the share token in the farming wallet.`,
        `Harvest and re-deposit the yield once a month; a compounding wallet shows the recurring activity these programs tend to count.`,
      ];
    default:
      return [
        `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`,
        `Repeat the core action once a month at a smaller size (about $${Math.round(capital * 0.25)}) so the wallet's history spans several months, not one day.`,
      ];
  }
}

/** The weekly qualifying action for a category: the small repeat visit that reads as an active user. */
function weeklyAction(kind: string, name: string): string {
  switch (kind) {
    case 'lending':
      return `Return once a week to top up the supply by a few dollars or nudge the borrow; a lending wallet that only ever deposits once reads as parked, not active.`;
    case 'cdp':
      return `Return once a week to check the vault's collateral ratio and add a small amount of collateral or minted debt; steady vault management is the activity CDP programs can verify.`;
    case 'dex':
      return `Return once a week for one more small swap through ${name}'s own interface and a glance at the LP position's range; weekly volume plus standing liquidity is the pair these programs count.`;
    case 'derivatives':
      return `Return once a week to place one more resting limit order or adjust the open position; a venue's snapshot sees order-book presence, not a single deposit.`;
    case 'chain':
      return `Return once a week to use one more native app on the chain — rotate between a swap, a lend and a mint — so the address accumulates distinct contract interactions.`;
    case 'prediction':
      return `Return once a week to take one position in a different market on ${name}; breadth across markets and weeks is what separates a user from a one-day volume spike.`;
    default:
      return `Return once a week for one small qualifying action — a deposit top-up, a swap, a harvest or a vote — so the wallet reads as an active user across the whole window.`;
  }
}

/** The category's own risk, stated plainly, with the habit that contains it. */
function riskStep(kind: string, p: SnapshotProtocol, capital: number): string {
  const name = p.name;
  switch (kind) {
    case 'lending':
    case 'cdp':
      return `Risk: the borrow leg can be liquidated if collateral falls fast. Keep the health factor above 1.6, set a price alert, and never borrow against a volatile asset at more than 40% of the position.`;
    case 'dex':
      return `Risk: liquidity positions lose to impermanent loss when the pair's prices diverge. Prefer stable or correlated pairs, and treat any IL beyond about 5% of the $${capital} as the signal to withdraw.`;
    case 'derivatives':
      return `Risk: leveraged margin can be wiped out by one sharp move. Cap leverage at 2x, size the position so a 20% adverse move costs under a fifth of the $${capital}, and keep spare margin in the wallet.`;
    case 'rwa':
      return `Risk: ${name}'s asset depends on off-chain assets and an issuer's reporting. Read the latest attestation before depositing, and keep this to money you can leave locked for months.`;
    case 'chain':
      return `Risk: a young chain's bridge is its weakest point. Bridge in two tranches a week apart, and keep no more on the chain than the farm actually needs.`;
    case 'prediction':
      return `Risk: a prediction position can go to zero by design. Never add to a losing market to "average in"; the $${capital} budget is the whole exposure.`;
    case 'basis':
      return `Risk: basis trades can unwind when funding flips negative. Check the funding sign monthly and exit if it stays negative for two checks in a row.`;
    case 'staking':
      return `Risk: unstaking queues and slashing sit between you and the $${capital}. Learn the unbonding period before staking, and keep a separate liquid reserve outside ${name}.`;
    default:
      return `Risk: ${name} is unaudited until proven otherwise, and a pre-token protocol can change its rules at any time. Keep the position to the $${capital} budgeted here, and re-check the protocol's own announcements monthly.`;
  }
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time,
 * derived from the protocol's own record (category, chains, TVL, age) — never
 * from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const kind = planKind(p);
  const [core1, core2] = coreActions(kind, p, capital, chain);
  const gas = capital >= 200 ? 8 : capital >= 100 ? 5 : 3;
  return [
    {
      text: `Use a fresh wallet funded with only the $${capital} this plan needs plus gas, and keep its seed phrase offline; one wallet per protocol keeps a compromised farm from touching the rest.`,
      cost: 'under $3 of gas to fund and make the first transaction',
      time: '10 minutes',
    },
    { text: core1, cost: `$${capital} of capital and about $${gas} of gas`, time: '15 minutes to set up' },
    { text: core2, cost: 'about $2 of gas', time: '10 minutes' },
    {
      text: weeklyAction(kind, p.name),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days; launch snapshots are taken over time, and a position opened and closed inside one week is the pattern programs filter out first.`,
      cost: `the $${capital} stays in the position for the window`,
      time: `${hold} days`,
    },
    { text: riskStep(kind, p, capital), cost: 'no fee; the habit is the cost', time: '5 minutes to set up alerts' },
    {
      text: `When a launch or points page appears, claim only from the link ${p.name} itself publishes, and log the wallet, dates and transaction hashes in a farm log so the position can be repeated or unwound.`,
      cost: 'never pay a third party to claim; the check itself is free',
      time: '10 minutes',
    },
  ];
}

// ------------------------------------------------------------------ dashboard data

/** A live-token protocol: it already trades, so the dashboard shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

/** The dashboard's copy of one board row: everything the page renders, farm plan included. */
export interface RadarRow extends BoardRow {}

/** Everything the dashboard needs: the board, the live yardstick, the priors table and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_median_ratio: number;
  priors: CategoryPrior[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  universe_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  protocols: SnapshotProtocol[];
}

/** The live-token yardstick rows, by market cap. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const priors = [...categoryPriors(snapshot.protocols, model).values()].sort((a, b) => b.prior - a.prior || (a.category < b.category ? -1 : 1));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_median_ratio: round4(globalMedianRatio(snapshot.protocols)),
    priors,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => r.tier === 'early').length,
    live_size: live.length,
    universe_size: snapshot.protocols.length,
    rows: board,
    live,
    protocols: snapshot.protocols,
  };
  return { board, radar };
}

// ------------------------------------------------------------------ snapshot in, board checked

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not a protocol in the snapshot`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
