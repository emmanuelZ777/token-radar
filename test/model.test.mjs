// Self-check: the peer multiple is a size curve, the category shift is shrunk, and the board stays ordered.
import { readFileSync } from 'node:fs';
import { buildRadar, parseSnapshot, peerMultiples, MODEL, boardIssue, isPreToken } from '../lib/model.ts';

const snap = parseSnapshot(readFileSync(process.argv[2], 'utf8'));
const peers = peerMultiples(snap, MODEL);
const at = (tvl) => {
  const p = { slug: 'x', name: 'x', category: 'Probe Category', chains: [], tvl_usd: tvl, change_7d: null, mcap_usd: null, listed_at: null, gecko_id: null, symbol: null };
  return peerMultiples({ ...snap, protocols: [...snap.protocols, p] }, MODEL).get('Probe Category').median;
};
const small = at(5e7), big = at(3e9);
console.log(`multiple at $50M: ${small.toFixed(4)}  at $3B: ${big.toFixed(4)}  (smaller TVL must imply a higher multiple)`);
if (!(small > big)) throw new Error('the size curve does not fall with TVL');

const rc = peers.get('Lending');
console.log(`Lending: ${rc.median.toFixed(4)}x from ${rc.samples} trading peers, fallback=${rc.fallback}`);
if (rc.samples < 4) throw new Error('Lending should have trading peers');
if (rc.median >= peers.get('Liquid Staking').median) throw new Error('the shrunk category shift should keep Lending below Liquid Staking');

const { board, radar } = buildRadar(snap, MODEL);
const issue = boardIssue(board, snap);
if (issue !== null) throw new Error(issue);
const pre = snap.protocols.filter(isPreToken);
for (const slug of snap.watchlist) if (!board.some((r) => r.slug === slug)) throw new Error(`board misses ${slug}`);
const steps = board.flatMap((r) => r.farm_steps);
console.log(`board: ${board.length} rows (${snap.watchlist.length} watchlist), ${new Set(steps).size} distinct farm steps of ${steps.length}`);
console.log(`live view: ${radar.live.length} trading protocols, top ${radar.live[0]?.name}`);
console.log(`pre-token protocols in the file: ${pre.length}`);
