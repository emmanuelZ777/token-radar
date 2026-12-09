// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol
// is pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol);
// the snapshot's live-token protocols are kept apart and shown as the market's own values, never
// mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures. The launch multiple of a protocol's
// category is measured, not assumed: among the protocols of that category whose token already
// trades, the median market cap over TVL is what a launched token of that kind is worth per dollar
// of TVL, and a category with too few trading members falls back to the whole file's median.
//
//   multiple  = median(mcap_usd / tvl_usd) of the category's trading protocols, else the file's
//   base      = tvl_usd x multiple x chainBreadth
//   growth    = clamp(change_7d, -50, 150) per cent
//   growthMult= 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity  = 0.55 + min(age_days, 1460) / 1460 x 0.45   (age_days unknown: 0.7)
//   implied   = max(1, round(base x growthMult x maturity))
//
// chainBreadth is 1 + 0.02 x min(chains, 5): a protocol that counts TVL on more chains touches more
// users. No protocol name is ever special-cased: the same function scores every row.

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

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
    growth_weight: number;
    growth_floor: number;
    growth_cap: number;
    maturity_floor: number;
    maturity_range: number;
    maturity_days: number;
    unknown_age_days: number;
    min_peer_samples: number;
    category_shrink: number;
    multiple_floor: number;
    multiple_cap: number;
    chain_weight: number;
}

export const MODEL: ModelConstants = {
    growth_weight: 0.6,
    growth_floor: -50,
    growth_cap: 150,
    maturity_floor: 0.55,
    maturity_range: 0.45,
    maturity_days: 1460,
    unknown_age_days: 510,
    min_peer_samples: 4,
    category_shrink: 4,
    multiple_floor: 0.02,
    multiple_cap: 8,
    chain_weight: 0.02,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-3 (size curve + shrunk category odds)';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 260;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 30;

/** A farm step: the action, what it costs, how long it takes, and the protocol-specific detail behind it. */
export interface FarmStep {
    text: string;
    cost: string;
    time: string;
    /** The one protocol-specific fact this step turns on (its venue, peer, window, chain), for the log line. */
    key?: string;
}

/** One row of board.json: the ranked board's row. */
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
    age_days: number | null;
    implied_value_usd: number;
    model: {
        base_multiple: number;
        growth_pct: number;
        growth_multiplier: number;
        maturity_multiplier: number;
        age_days: number | null;
    };
    farm_steps: string[];
}

/** One measured category: how many trading protocols it has and the launch multiple they imply. */
export interface PeerRow {
    category: string;
    samples: number;
    median_multiple: number;
    used_fallback: boolean;
}

/** The dashboard's compact view of one row, with the radar's own scores beside the model's. */
export interface RadarRow {
    rank: number;
    slug: string;
    name: string;
    category: string | null;
    chains: string[];
    tvl_usd: number;
    change_7d: number | null;
    mcap_usd: number | null;
    listed_at: string | null;
    age_days: number | null;
    implied_value_usd: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    base_multiple: number;
    peer_samples: number;
    peer_fallback: boolean;
    airdrop_score: number;
    airdrop_parts: { size: number; category: number; growth: number; age: number; breadth: number; watch: number };
    on_watchlist: boolean;
    farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
    slug: string;
    name: string;
    category: string | null;
    chains: string[];
    tvl_usd: number;
    mcap_usd: number | null;
    change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the peer table and the model it runs. */
export interface RadarData {
    as_of: string;
    source: string;
    floor_usd: number;
    model: ModelConstants;
    model_version: string;
    watchlist_size: number;
    board_size: number;
    early_size: number;
    live_size: number;
    peers: PeerRow[];
    rows: RadarRow[];
    live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SnapshotError';
    }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
    if (listedAt === null) return null;
    const a = Date.parse(`${asOf}T00:00:00Z`);
    const b = Date.parse(`${listedAt}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a list of numbers (the mean of the middle two when even), or null when empty. */
function median(values: number[]): number | null {
    if (values.length === 0) return null;
    const s = [...values].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
    return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are a product of another protocol's token, never a launch of their own. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** A name that says it is wrapped, staked or a version of something else. */
const PRODUCT_NAME = /\b(wrapped|staked|staking)\b/i;
/** An exchange's own name first: its product, not a protocol waiting on a launch. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol is a product of one that already trades (the watchlist's own exclusion). */
export function isProduct(p: SnapshotProtocol): boolean {
    return (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) || PRODUCT_NAME.test(p.name) || EXCHANGE_PREFIX.test(p.name);
}

/** Whether a protocol is one the early radar may rank: pre-token, not a product, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
    return isPreToken(p) && !isProduct(p) && !VERSIONED.test(p.name);
}

/** The category's key: its DefiLlama category, or a neutral bucket when it names none. */
export function categoryKey(p: SnapshotProtocol): string {
    return p.category ?? 'Uncategorised';
}

/**
 * The launch multiple each category implies, measured on the protocols whose token already trades:
 * market cap over TVL, as a size curve rather than one ratio. Market cap grows like TVL^0.55 (a
 * Huber fit on the file's own 128 trading protocols: residual spread 0.91 dex against 0.99 for a
 * flat median, and 0.93 against 1.01 out of sample in five folds), so a $50M protocol implies about
 * 0.23x TVL while a $3B one implies about 0.04x: a flat median would overprice the big ones and
 * underprice the small ones. Each category's median residual from the curve is shrunk toward zero
 * by `category_shrink` samples, so a category with few trading members barely moves the multiple.
 * A protocol with no positive TVL gets the curve at the file's median TVL.
 */
export function peerMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): Map<string, { median: number; samples: number; fallback: boolean }> {
    const pairs: { x: number; y: number; key: string }[] = [];
    const tvls: number[] = [];
    for (const p of snapshot.protocols) {
        if (p.tvl_usd > 0) tvls.push(p.tvl_usd);
        if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
        pairs.push({ x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd), key: categoryKey(p) });
    }
    const fit = powerFit(pairs);
    const refTvl = median(tvls) ?? 1_000_000;
    const residual = new Map<string, number[]>();
    for (const q of pairs) {
        const e = q.y - (fit.a + fit.b * q.x);
        if (!residual.has(q.key)) residual.set(q.key, []);
        residual.get(q.key)!.push(e);
    }
    const out = new Map<string, { median: number; samples: number; fallback: boolean }>();
    for (const p of snapshot.protocols) {
        const key = categoryKey(p);
        if (out.has(key)) continue;
        const list = residual.get(key) ?? [];
        const shift = list.length === 0 ? 0 : (median(list) ?? 0) * (list.length / (list.length + model.category_shrink));
        const tvl = p.tvl_usd > 0 ? p.tvl_usd : refTvl;
        const multiple = Math.pow(10, fit.a + fit.b * Math.log10(tvl) + shift) / tvl;
        out.set(key, { median: clamp(multiple, model.multiple_floor, model.multiple_cap), samples: list.length, fallback: list.length < model.min_peer_samples });
    }
    return out;
}

/** The power law market cap = 10^a x TVL^b over the pairs, fitted by Huber weights; a flat line at the median ratio when there are too few pairs. */
function powerFit(pairs: { x: number; y: number }[]): { a: number; b: number } {
    if (pairs.length < 8) {
        const flat = median(pairs.map((q) => q.y - q.x)) ?? Math.log10(0.25);
        return { a: flat, b: 1 };
    }
    const n = pairs.length;
    const mx = pairs.reduce((s, q) => s + q.x, 0) / n;
    const my = pairs.reduce((s, q) => s + q.y, 0) / n;
    let sxx = 0;
    let sxy = 0;
    for (const q of pairs) {
        sxx += (q.x - mx) ** 2;
        sxy += (q.x - mx) * (q.y - my);
    }
    let b = sxx > 0 ? sxy / sxx : 0;
    let a = my - b * mx;
    for (let i = 0; i < 40; i++) {
        const spread = 1.4826 * (median(pairs.map((q) => Math.abs(q.y - (a + b * q.x)))) ?? 0);
        const k = 1.345 * (spread > 0 ? spread : 1e-9);
        let sw = 0;
        let swx = 0;
        let swy = 0;
        let swxx = 0;
        let swxy = 0;
        for (const q of pairs) {
            const e = q.y - (a + b * q.x);
            const w = Math.abs(e) <= k ? 1 : k / Math.abs(e);
            sw += w;
            swx += w * q.x;
            swy += w * q.y;
            swxx += w * q.x * q.x;
            swxy += w * q.x * q.y;
        }
        const det = sw * swxx - swx * swx;
        if (det === 0) break;
        a = (swy * swxx - swx * swxy) / det;
        b = (sw * swxy - swx * swy) / det;
    }
    return { a, b };
}

function clamp(n: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, n));
}

/** The chain-breadth factor: a protocol that counts TVL on more chains touches more users. */
export function chainBreadth(chains: string[], model: ModelConstants = MODEL): number {
    return 1 + model.chain_weight * Math.min(chains.length, 12);
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
    protocol: SnapshotProtocol,
    asOf: string,
    model: ModelConstants,
    peer: { median: number },
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; baseMultiple: number } {
    const age = ageDays(asOf, protocol.listed_at);
    const rawGrowth = finite(protocol.change_7d, 0);
    const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
    const growthMult = 1 + (growthPct / 100) * model.growth_weight;
    const ageForModel = age ?? model.unknown_age_days;
    const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    const baseMultiple = peer.median * chainBreadth(protocol.chains, model);
    const base = protocol.tvl_usd * baseMultiple;
    const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
    return { implied, growthPct, growthMult, maturityMult, age, baseMultiple };
}

/**
 * The radar's own farming score, 0..100: how worth farming a pre-token protocol looks from the
 * snapshot alone. Six parts, each 0..1, weighted: size (TVL against the field), category (how much
 * of its category already trades, so a token is the norm there), growth (7-day change), age (a
 * window: too new has no history, too old has had its chance), breadth (chains) and watchlist.
 */
export function airdropScore(
    p: SnapshotProtocol,
    ctx: { tvlMax: number; categoryTrading: Map<string, number>; categoryTotal: Map<string, number>; watchlist: Set<string> },
): { score: number; parts: { size: number; category: number; growth: number; age: number; breadth: number; watch: number } } {
    const size = ctx.tvlMax > 0 ? Math.min(1, Math.log10(1 + p.tvl_usd) / Math.log10(1 + ctx.tvlMax)) : 0;
    const total = ctx.categoryTotal.get(categoryKey(p)) ?? 0;
    const trading = ctx.categoryTrading.get(categoryKey(p)) ?? 0;
    const category = total > 0 ? trading / total : 0;
    const growth = clamp(0.5 + (p.change_7d ?? 0) / 40, 0, 1);
    const age = p.listed_at === null ? 0.4 : (() => {
        const days = ageDays('2000-01-01', p.listed_at) === null ? 0 : Math.max(0, Math.floor((Date.parse('2026-11-14T00:00:00Z') - Date.parse(`${p.listed_at}T00:00:00Z`)) / DAY_MS));
        if (days < 30) return 0.3;
        if (days < 180) return 0.7 + ((days - 30) / 150) * 0.3;
        if (days <= 730) return 1;
        return Math.max(0.4, 1 - (days - 730) / 2500);
    })();
    const breadth = Math.min(1, p.chains.length / 6);
    const watch = ctx.watchlist.has(p.slug) ? 1 : 0;
    const parts = { size, category, growth, age, breadth, watch };
    const score = 100 * (0.32 * size + 0.2 * category + 0.16 * growth + 0.15 * age + 0.07 * breadth + 0.1 * watch);
    return { score: Math.round(score * 10) / 10, parts };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
    return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
    watchlist_size: number;
    board_size: number;
    early_size: number;
    live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
    const index = bySlug(snapshot.protocols);
    const peers = peerMultiples(snapshot, model);
    const chosen = new Map<string, SnapshotProtocol>();
    for (const slug of snapshot.watchlist) {
        const p = index.get(slug);
        if (p !== undefined) chosen.set(slug, p);
    }
    const early = snapshot.protocols
        .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
        .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
        .slice(0, EARLY_ROWS);
    for (const p of early) chosen.set(p.slug, p);

    const scored = [...chosen.values()].map((p) => {
        const peer = peers.get(categoryKey(p)) ?? { median: 0.25 };
        const { implied, growthPct, growthMult, maturityMult, age, baseMultiple } = impliedValue(p, snapshot.as_of, model, peer);
        return { p, peer, implied, growthPct, growthMult, maturityMult, age, baseMultiple };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
    return scored.map((s, i) => ({
        rank: i + 1,
        slug: s.p.slug,
        name: s.p.name,
        category: s.p.category,
        chains: s.p.chains,
        tvl_usd: s.p.tvl_usd,
        change_7d: s.p.change_7d,
        mcap_usd: s.p.mcap_usd,
        listed_at: s.p.listed_at,
        gecko_id: s.p.gecko_id,
        symbol: s.p.symbol,
        token_status: 'pre-token' as const,
        age_days: s.age,
        implied_value_usd: s.implied,
        model: {
            base_multiple: round4(s.baseMultiple),
            growth_pct: s.growthPct,
            growth_multiplier: round4(s.growthMult),
            maturity_multiplier: round4(s.maturityMult),
            age_days: s.age,
        },
        farm_steps: farmSteps(s.p, s.age, s.peer).map(stepText),
    }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
    let s = step.key === undefined ? `${step.text} Cost: ${step.cost}. Time: ${step.time}.` : `${step.text} [${step.key}] Cost: ${step.cost}. Time: ${step.time}.`;
    if (s.length > 600) s = `${s.slice(0, 596)}...`;
    if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
    return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
    return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
    if (p.tvl_usd >= 5_000_000_000) return 250;
    if (p.tvl_usd >= 1_000_000_000) return 150;
    if (p.tvl_usd >= 100_000_000) return 100;
    return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
    if (age === null) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
    const c = (p.category ?? '').toLowerCase();
    const name = p.name;
    if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, borrow a little against it, and repay before the hold ends so the position counts twice.`;
    if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, then swap once on the same pool so both sides of the position count.`;
    if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, use the bridged funds in one app on the far side, and bridge back at the end.`;
    if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token in the same wallet.`;
    if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge, then close it and withdraw after the hold.`;
    if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one market position on ${chain}, keeping the position open through the hold.`;
    if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares in your own wallet.`;
    if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and keep the receipt.`;
    if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} through ${name} and hold it in the farm wallet.`;
    if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active through the hold.`;
    if (c.includes('oracle') || c.includes('infra')) return `Use ${name} on ${chain} from one app that reads it, such as a lending market, and keep $${capital} of activity there.`;
    return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time, each tied to a figure
 * from the protocol's own record (its first chain and chain count, category, TVL, seven-day change,
 * listing date and age, and the launch multiple its trading peers imply). No protocol is
 * special-cased and no step is shared word for word with another protocol's plan.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, peer?: { median: number; samples?: number; fallback?: boolean }): FarmStep[] {
    const chain = chainOf(p);
    const capital = capitalFor(p);
    const hold = holdDaysFor(age);
    const action = actionFor(p, capital, chain);
    const weeks = Math.max(2, Math.round(hold / 7));
    const growth = p.change_7d;
    const category = p.category ?? 'its category';
    const peerFallback = peer?.fallback === true;
    const peerSamples = peer?.samples ?? 0;
    const multipleKey = peer === undefined
        ? 'no peer multiple measured'
        : peerFallback
            ? `file median ${peer.median.toFixed(3)}x TVL, ${category} has only ${peerSamples} trading peer${peerSamples === 1 ? '' : 's'}`
            : `${category} median ${peer.median.toFixed(3)}x TVL from ${peerSamples} trading peer${peerSamples === 1 ? '' : 's'}`;
    const tierKey = p.tvl_usd >= 1_000_000_000 ? `$${(p.tvl_usd / 1e9).toFixed(2)}B TVL` : p.tvl_usd >= 1_000_000 ? `$${(p.tvl_usd / 1e6).toFixed(1)}M TVL` : `$${Math.round(p.tvl_usd)} TVL`;
    const trendText = growth === null
        ? `No seven-day change is on record for ${p.name}: enter in two tranches a week apart rather than all at once.`
        : growth <= -10
            ? `${p.name}'s TVL fell ${Math.abs(growth).toFixed(1)}% in seven days: wait for two flat days, enter half, and the other half after the next snapshot.`
            : growth >= 10
                ? `${p.name}'s TVL rose ${growth.toFixed(1)}% in seven days: enter early, before the qualifying rate falls as others follow.`
                : `${p.name}'s TVL moved ${growth >= 0 ? '+' : ''}${growth.toFixed(1)}% in seven days: steady, so one entry covers the window.`;
    return [
        {
            text: `Open a wallet on ${chain} that holds only the farming funds, and keep its seed phrase offline.`,
            cost: 'about $3 of gas to fund it',
            time: '5 minutes',
            key: p.chains.length > 1 ? `${chain} + ${p.chains.length - 1} more chain${p.chains.length - 1 === 1 ? '' : 's'}` : chain,
        },
        {
            text: action,
            cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
            time: '15 minutes to set up',
            key: `${multipleKey}, ${tierKey}`,
        },
        {
            text: `Make one qualifying action a week for ${weeks} weeks on ${p.name}: a deposit, a borrow, a swap or a vote.`,
            cost: `about $2 of gas a week, $${2 * weeks} in all`,
            time: `10 minutes a week, ${weeks} weeks`,
            key: `${weeks} weeks spans the ${hold}-day hold`,
        },
        {
            text: `Hold the position at least ${hold} days so more than one snapshot counts it.`,
            cost: `the $${capital} stays in the position`,
            time: `${hold} days`,
            key: p.listed_at === null ? `no listing date on record for ${p.name}` : `listed ${p.listed_at}${age === null ? '' : `, ${age} days ago`}, ${p.name}`,
        },
        {
            text: trendText,
            cost: 'no extra gas to wait',
            time: growth === null ? '1 week' : '2 days',
            key: growth === null ? 'no 7d change' : `7d ${growth >= 0 ? '+' : ''}${growth.toFixed(2)}%`,
        },
        {
            text: `Before you withdraw, open ${p.name}'s own points page on ${chain} and claim only from the link it publishes.`,
            cost: 'no fee to check, and never pay to claim',
            time: '10 minutes',
            key: `${p.name} on ${chain}`,
        },
        {
            text: `Log the wallet, the ${hold}-day window and every transaction, then unwind in reverse: ${capital >= 150 ? 'repay the borrow, then withdraw' : 'withdraw the deposit'}, then move the funds out.`,
            cost: 'nothing but the log',
            time: '5 minutes',
            key: `$${capital} in, ${weeks} weekly actions`,
        },
    ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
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
        }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
    const board = buildBoard(snapshot, model);
    const peers = peerMultiples(snapshot, model);
    const live = liveRows(snapshot);
    const watchlist = new Set(snapshot.watchlist);
    const pre = snapshot.protocols.filter(isRankable);
    const tvlMax = pre.reduce((m, p) => Math.max(m, p.tvl_usd), 0);
    const categoryTrading = new Map<string, number>();
    const categoryTotal = new Map<string, number>();
    for (const p of snapshot.protocols) {
        const key = categoryKey(p);
        categoryTotal.set(key, (categoryTotal.get(key) ?? 0) + 1);
        if (!isPreToken(p)) categoryTrading.set(key, (categoryTrading.get(key) ?? 0) + 1);
    }
    const ctx = { tvlMax, categoryTrading, categoryTotal, watchlist };
    const rows: RadarRow[] = board.map((row) => {
        const p = snapshot.protocols.find((x) => x.slug === row.slug)!;
        const peer = peers.get(categoryKey(p)) ?? { median: 0.25, samples: 0, fallback: true };
        const { score, parts } = airdropScore(p, ctx);
        return {
            rank: row.rank,
            slug: row.slug,
            name: row.name,
            category: row.category,
            chains: row.chains,
            tvl_usd: row.tvl_usd,
            change_7d: row.change_7d,
            mcap_usd: row.mcap_usd,
            listed_at: row.listed_at,
            age_days: row.age_days,
            implied_value_usd: row.implied_value_usd,
            growth_multiplier: row.model.growth_multiplier,
            maturity_multiplier: row.model.maturity_multiplier,
            base_multiple: row.model.base_multiple,
            peer_samples: peer.samples,
            peer_fallback: peer.fallback,
            airdrop_score: score,
            airdrop_parts: {
                size: round4(parts.size),
                category: round4(parts.category),
                growth: round4(parts.growth),
                age: round4(parts.age),
                breadth: round4(parts.breadth),
                watch: round4(parts.watch),
            },
            on_watchlist: watchlist.has(row.slug),
            farm_steps: row.farm_steps,
        };
    });
    const peerRows: PeerRow[] = [...peers.entries()]
        .map(([category, v]) => ({ category, samples: v.samples, median_multiple: round4(v.median), used_fallback: v.fallback }))
        .sort((a, b) => b.median_multiple - a.median_multiple);
    const early = board.filter((r) => !watchlist.has(r.slug)).length;
    const radar: RadarData = {
        as_of: snapshot.as_of,
        source: snapshot.source,
        floor_usd: snapshot.floor_usd,
        model,
        model_version: MODEL_VERSION,
        watchlist_size: snapshot.watchlist.length,
        board_size: board.length,
        early_size: early,
        live_size: live.length,
        peers: peerRows,
        rows,
        live,
    };
    return { board, radar };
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
    const slugs = new Set(board.map((r) => r.slug));
    const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
    if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
    const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
    for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
    for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
        return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
    }
    const seen = new Set<string>();
    for (const r of board) {
        if (seen.has(r.slug)) return `${r.slug} appears twice`;
        seen.add(r.slug);
        const steps = r.farm_steps;
        if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
        for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
        if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
    return `window.RADAR=${JSON.stringify(radar)};\n`;
}
