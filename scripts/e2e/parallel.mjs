/**
 * `npm run e2e -- --parallel[=N]`: each group (scripts/e2e/groups.mjs) in its own `node scripts/e2e.mjs <group>`
 * process, with its own host port and its own Chrome, N at a time (default 2; E2E_JOBS sets it too). The checks
 * wait on real time (bot delays, countdowns, animations), so on a busy machine more at once makes them time out:
 * check the load first. Longest groups start first. Each group's output is printed in one piece when it
 * ends, then a summary; the exit code is 1 when any group failed.
 *
 * Ports: counting up from E2E_PORT (default 5188), skipping ports in use and the ones in RESERVED.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';

/** Never handed to a group: Vite's default, this repo's dev server, and ports kept for other local runs. */
const RESERVED = new Set([5173, 5273, 5188, 5190, 5196]);

/** Rough order by how long each group takes (longest first), so the run does not end on one long game. */
const SLOW_FIRST = ['dalmuti', 'sixnimmt', 'marble', 'justone', 'nothanks', 'skull', 'shell', 'avalon', 'highcard'];

const free = (port) =>
  new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, () => s.close(() => resolve(true)));
  });

export async function runParallel(selected, jobsArg) {
  const jobs = Math.max(1, Number(jobsArg) || Number(process.env.E2E_JOBS) || Math.min(2, availableParallelism()));
  const rank = (g) => (SLOW_FIRST.includes(g) ? SLOW_FIRST.indexOf(g) : -1); // unknown (new) games first
  const queue = [...selected].sort((a, b) => rank(a) - rank(b));
  const given = new Set();
  let next = Number(process.env.E2E_PORT) || 5188;
  let lock = Promise.resolve();
  // One caller at a time, so two groups never get the same port or one that was not checked.
  const port = () =>
    (lock = lock.then(async () => {
      for (; ; next++) if (!RESERVED.has(next) && !given.has(next) && (await free(next))) return given.add(next), next++;
    }));

  console.log(`Browser checks: ${queue.length} groups, ${jobs} at a time (${queue.join(', ')})`);
  const started = Date.now();
  const results = [];
  async function worker() {
    for (let group; (group = queue.shift()); ) {
      const p = await port();
      const t0 = Date.now();
      console.log(`  start ${group} on port ${p}`);
      const child = spawn(process.execPath, [new URL('../e2e.mjs', import.meta.url).pathname, group], {
        env: { ...process.env, E2E_PORT: String(p) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      const code = await new Promise((resolve) => child.on('close', (c, sig) => resolve(c ?? sig)));
      const secs = Math.round((Date.now() - t0) / 1000);
      const checks = out.match(/(\d+)\/(\d+) checks passed/)?.[0] ?? 'no summary';
      results.push({ group, ok: code === 0, secs, checks });
      console.log(`\n==== ${group} (port ${p}, ${secs} s): ${code === 0 ? 'passed' : `FAILED (exit ${code})`} ====\n${out.trimEnd()}\n`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, worker));

  console.log(`\nAll groups in ${Math.round((Date.now() - started) / 1000)} s:`);
  for (const r of results) console.log(`  ${r.ok ? 'pass' : 'FAIL'}  ${r.group.padEnd(10)} ${String(r.secs).padStart(4)} s  ${r.checks}`);
  return results.every((r) => r.ok) ? 0 : 1;
}
