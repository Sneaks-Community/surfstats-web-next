// Load benchmark for a running instance: cached and uncached requests at a fixed concurrency,
// reporting p50/p95/max latency, requests, errors, response bytes and database load. Point it at a
// read-only database copy and its own Valkey, with the rate limits raised (README "Tests"):
//
//   BASE_URL=http://127.0.0.1:3100 CONCURRENCY=10 REQUESTS=300 node scripts/bench.ts
//
// BENCH_DB_HOST/PORT/USER/PASSWORD (optional) add SHOW GLOBAL STATUS deltas for the database load.
import mysql from 'mysql2/promise';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3100';
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 10);
const REQUESTS = Number(process.env.REQUESTS ?? 300);
const HEADERS = { 'Sec-Fetch-Site': 'same-origin' }; // the API's origin guard wants a same-origin signal

interface Result { ms: number; status: number; bytes: number }

async function hit(path: string): Promise<Result> {
  const start = performance.now();
  try {
    const res = await fetch(BASE + path, { headers: HEADERS });
    const bytes = (await res.arrayBuffer()).byteLength;
    return { ms: performance.now() - start, status: res.status, bytes };
  } catch {
    return { ms: performance.now() - start, status: 0, bytes: 0 };
  }
}

/** Runs `paths` through `CONCURRENCY` workers, in order. */
async function run(paths: string[]): Promise<{ results: Result[]; seconds: number }> {
  const results: Result[] = [];
  let next = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < paths.length) results.push(await hit(paths[next++]));
  }));
  return { results, seconds: (performance.now() - start) / 1000 };
}

const DB_COUNTERS = ['Questions', 'Handler_read_next', 'Handler_read_rnd_next', 'Innodb_rows_read', 'Slow_queries', 'Created_tmp_disk_tables'];
const db = process.env.BENCH_DB_HOST
  ? await mysql.createConnection({
    host: process.env.BENCH_DB_HOST,
    port: Number(process.env.BENCH_DB_PORT ?? 3306),
    user: process.env.BENCH_DB_USER,
    password: process.env.BENCH_DB_PASSWORD,
  })
  : null;

async function dbStatus(): Promise<Map<string, number>> {
  if (!db) return new Map();
  const [rows] = await db.query<Array<{ Variable_name: string; Value: string } & mysql.RowDataPacket>>('SHOW GLOBAL STATUS');
  return new Map(rows.filter((r) => DB_COUNTERS.includes(r.Variable_name)).map((r) => [r.Variable_name, Number(r.Value)]));
}

function report(name: string, { results, seconds }: { results: Result[]; seconds: number }, before: Map<string, number>, after: Map<string, number>): void {
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p: number) => ms[Math.min(ms.length - 1, Math.floor((p / 100) * ms.length))].toFixed(0);
  const statuses = new Map<number, number>();
  for (const r of results) statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
  const bytes = results.reduce((sum, r) => sum + r.bytes, 0);
  const load = DB_COUNTERS.filter((k) => after.has(k)).map((k) => `${k} +${(after.get(k) ?? 0) - (before.get(k) ?? 0)}`).join(', ');

  console.warn([
    `${name}: ${results.length} requests at concurrency ${CONCURRENCY} in ${seconds.toFixed(1)}s (${(results.length / seconds).toFixed(1)}/s)`,
    `  latency ms: p50 ${pct(50)}, p95 ${pct(95)}, max ${ms[ms.length - 1].toFixed(0)}`,
    `  statuses: ${[...statuses].map(([s, n]) => `${s || 'failed'} x${n}`).join(', ')}`,
    `  response bytes (decoded): ${(bytes / 1024 / 1024).toFixed(1)} MiB, ${(bytes / results.length / 1024).toFixed(1)} KiB each`,
    ...(load ? [`  database: ${load}`] : []),
  ].join('\n'));
}

async function scenario(name: string, paths: string[]): Promise<void> {
  const before = await dbStatus();
  const outcome = await run(paths);
  report(name, outcome, before, await dbStatus());
}

// Real map names, from the sitemap.
const sitemap = await (await fetch(`${BASE}/sitemap.xml`)).text();
const maps = [...sitemap.matchAll(/\/maps\/([A-Za-z0-9_-]+)</g)].map((m) => m[1]);
if (maps.length === 0) throw new Error(`No maps in ${BASE}/sitemap.xml`);
const pick = <T,>(list: T[], i: number): T => list[i % list.length];

// Cached: a fixed set, warmed once, then repeated.
const hot = ['/', '/maps', '/players', '/players/countries', `/maps/${maps[0]}`, `/api/maps/${maps[0]}/records?page=1`, '/api/search?q=surf'];
await run(hot);
await scenario('cached', Array.from({ length: REQUESTS }, (_, i) => pick(hot, i)));

// Uncached: every request a key nobody has asked for yet (deep players pages, new searches, other
// maps' leaderboards). Run it against a fresh Valkey, or later runs will find these cached.
const seed = Date.now();
const letters = 'abcdefghijklmnopqrstuvwxyz';
const cold = Array.from({ length: REQUESTS }, (_, i) => {
  const n = seed + i * 7919;
  switch (i % 3) {
    case 0: return `/players?page=${100 + (n % 17000)}`;
    case 1: return `/players?q=${letters[n % 26]}${letters[(n >> 5) % 26]}${letters[(n >> 10) % 26]}`;
    default: return `/api/maps/${pick(maps, n)}/records?page=1&sort=date&dir=${i % 2 ? 'asc' : 'desc'}`;
  }
});
await scenario('uncached', cold);

await db?.end();
