// Pulls the pool's and DRep's public on-chain record from Koios and the latest videos from YouTube,
// and writes src/data/site.json. If a source is unreachable the previous snapshot is kept, so a
// network hiccup never breaks the build or blanks the numbers.
import { readFile, writeFile } from 'node:fs/promises';

const POOL_MAIN = 'pool1dhf4dt395f0c0ujnscazvzvw73ynzgwvtf5k4y9c907hwjdyaq4'; // JSP (public pool, shown in full)
const POOL2 = 'pool1tj3u8pz6732uy2ut3s90e0j880jyu9j0ve9vtu9zj5xzglhdlqy'; // RPSP (second pool, summary only)
const DREP = 'drep1ytydwpcwwa7p3ve9s0wthaqdeam8dkysee5anw6p4snk82g276p43';
const CHANNEL = 'UCBWyk1XiT0qRQwHYuasyv4Q';
const KOIOS = 'https://api.koios.rest/api/v1';
const OUT = new URL('../src/data/site.json', import.meta.url);

// Shelley epochs are exactly 5 days; epoch 208 began 2020-07-29T21:44:51Z.
const epochStart = (n) => new Date(Date.UTC(2020, 6, 29, 21, 44, 51) + (n - 208) * 432000000);

async function get(path, body) {
  const res = await fetch(`${KOIOS}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json();
}

async function pool(POOL = POOL_MAIN, full = true) {
  const [info] = await get('/pool_info', { _pool_bech32_ids: [POOL] });
  const updates = await get(`/pool_updates?_pool_bech32=${POOL}`);
  const history = (await get(`/pool_history?_pool_bech32=${POOL}`)).sort((a, b) => a.epoch_no - b.epoch_no);
  if (!info || history.length < 100) throw new Error('pool data incomplete');
  const first = updates.reduce((m, u) => (u.block_time < m.block_time ? u : m));
  const fees = new Set(history.map((h) => `${h.margin}|${h.fixed_cost}`));
  return {
    id: POOL,
    ticker: info.meta_json?.ticker ?? '',
    walletName: info.meta_json?.name ?? '',
    registeredAt: new Date(first.block_time * 1000).toISOString(),
    firstEpoch: history[0].epoch_no,
    lastEpoch: history.at(-1).epoch_no,
    epochs: history.length,
    blocks: info.block_count,
    margin: info.margin,
    fixedCost: Number(info.fixed_cost) / 1e6,
    feeNeverChanged: fees.size === 1,
    pledge: Number(info.pledge) / 1e6,
    livePledge: Number(info.live_pledge) / 1e6,
    liveStake: Number(info.live_stake) / 1e6,
    delegators: info.live_delegators,
    saturation: info.live_saturation,
    delegRewards: history.reduce((s, h) => s + Number(h.deleg_rewards || 0), 0) / 1e6,
    firstStake: Number(history[0].active_stake) / 1e6,
    firstDelegators: history[0].delegator_cnt,
    firstBlockEpoch: (history.find((h) => (h.block_cnt || 0) > 0) || {}).epoch_no ?? null,
    deleg100Epoch: (history.find((h) => h.delegator_cnt >= 100) || {}).epoch_no ?? null,
    series: !full ? undefined : history.map((h) => [h.epoch_no, h.block_cnt || 0]),
    recent: !full ? undefined : history.slice(-8).reverse().map((h) => ({
      epoch: h.epoch_no,
      from: epochStart(h.epoch_no).toISOString(),
      to: epochStart(h.epoch_no + 1).toISOString(),
      blocks: h.block_cnt || 0,
      stake: Number(h.active_stake) / 1e6,
      delegators: h.delegator_cnt,
      ros: h.epoch_ros,
    })),
  };
}

async function drep() {
  const [d] = await get('/drep_info', { _drep_ids: [DREP] });
  if (!d) throw new Error('drep not found');
  let registeredAt = null;
  try {
    const ups = await get(`/drep_updates?_drep_id=${DREP}`);
    const reg = ups.filter((u) => u.action === 'registered').sort((x, y) => x.block_time - y.block_time)[0];
    if (reg) registeredAt = new Date(reg.block_time * 1000).toISOString();
  } catch {}
  return { id: DREP, registeredAt, registered: d.drep_status === 'registered', active: d.active, votingPower: Number(d.amount || 0) / 1e6, delegators: d.live_delegator_count ?? null };
}

// Weekly ADA/USD closes since the pool started, from Kraken's public market data.
async function price() {
  const res = await fetch('https://api.kraken.com/0/public/OHLC?pair=ADAUSD&interval=10080', { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`kraken -> ${res.status}`);
  const j = await res.json();
  if (j.error && j.error.length) throw new Error(`kraken: ${j.error.join(',')}`);
  const key = Object.keys(j.result).find((k) => k !== 'last');
  const from = Date.UTC(2021, 3, 1) / 1000;
  const rows = j.result[key].filter((r) => r[0] >= from);
  if (rows.length < 100) throw new Error('price history too short');
  const peakRow = rows.reduce((m, r) => (+r[2] > +m[2] ? r : m));
  return {
    weekly: rows.map((r) => [r[0], +(+r[4]).toFixed(4)]),
    peak: +(+peakRow[2]).toFixed(2), peakAt: new Date(peakRow[0] * 1000).toISOString(),
    last: +(+rows.at(-1)[4]).toFixed(3), lastAt: new Date(rows.at(-1)[0] * 1000).toISOString(),
  };
}

async function network() {
  const res = await fetch(`${KOIOS}/pool_list?pool_status=eq.registered&select=pool_id_bech32`, { headers: { Prefer: 'count=exact', Range: '0-0' }, signal: AbortSignal.timeout(30000) });
  const total = Number((res.headers.get('content-range') || '').split('/')[1]);
  if (!total) throw new Error('no pool count');
  return { pools: total };
}

async function videos() {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`youtube -> ${res.status}`);
  const xml = await res.text();
  const pick = (s, tag) => (s.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1] || '';
  const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const list = xml.split('<entry>').slice(1).map((e) => ({ id: pick(e, 'yt:videoId'), title: unesc(pick(e, 'title')), published: pick(e, 'published') }));
  if (!list.length) throw new Error('no videos in feed');
  return list.slice(0, 3);
}

let prev = {};
try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
const next = { ...prev, channel: CHANNEL };
for (const [key, fn] of Object.entries({ pool: () => pool(POOL_MAIN, true), pool2: () => pool(POOL2, true), drep, price, network, videos })) {
  try { next[key] = await fn(); next.updatedAt = { ...(next.updatedAt || {}), [key]: new Date().toISOString() }; console.log(`ok   ${key}`); }
  catch (e) { console.warn(`keep ${key} (previous snapshot): ${e.message}`); }
}
if (!next.pool || !next.pool2 || !next.drep) { console.error('no pool/drep data and no previous snapshot'); process.exit(1); }
await writeFile(OUT, JSON.stringify(next) + '\n');
