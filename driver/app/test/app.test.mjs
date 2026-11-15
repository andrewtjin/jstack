import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { createRun, freePort, instancePath, ownershipChecks, readInstance, start, stop, waitUntilReady } from '../index.mjs';

const fixture = path.join(import.meta.dirname, 'fixtures', 'server');
const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-driver-test-'));
const startedPids = [];

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

const killTree = (pid) => {
  if (!alive(pid)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    process.kill(pid, 'SIGKILL');
  }
};

after(() => {
  for (const pid of startedPids) killTree(pid);
  fs.rmSync(runsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const serving = (port) => async () => {
  try {
    return (await fetch(`http://127.0.0.1:${port}/`)).ok;
  } catch {
    return false;
  }
};

const launch = async ({ child = false, port, listenPort } = {}) => {
  const { runId, dir } = createRun(runsDir);
  port ??= await freePort();
  const args = [fixture, String(listenPort ?? port), child ? '--child' : '--alone', dir];
  const instance = start({ dir, command: process.execPath, args, cwd: runsDir, port, label: 'fixture', match: dir, runId });
  startedPids.push(instance.pid);
  return { dir, port, instance };
};

const childOf = async (instance) => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const found = /child (\d+)/.exec(fs.readFileSync(instance.log, 'utf8'));
    if (found) {
      startedPids.push(Number(found[1]));
      return Number(found[1]);
    }
    await new Promise((wake) => setTimeout(wake, 100));
  }
  assert.fail(`no child pid in ${instance.log}`);
};

test('launch reaches ready and the instance record names the serving pid and port', async () => {
  const { dir, port, instance } = await launch();
  assert.equal(await waitUntilReady(instance, serving(port), 15_000), true);
  const record = readInstance(dir);
  assert.equal(record.port, port);
  assert.equal(record.pid, instance.pid);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), String(record.pid));
  assert.equal(path.dirname(record.log), dir);
  assert.match(fs.readFileSync(record.log, 'utf8'), new RegExp(`pid ${record.pid}`));
});

test('a probe that never passes times out and reports not ready', async () => {
  const { port, instance } = await launch();
  assert.equal(await waitUntilReady(instance, serving(port), 15_000), true);
  const started = Date.now();
  assert.equal(await waitUntilReady(instance, async () => false, 1_500), false);
  assert.ok(Date.now() - started >= 1_500);
});

const checksByName = (instance) => Object.fromEntries(ownershipChecks(instance).map((check) => [check.name, check]));

test('a run whose port another process listens on fails the ownership check', async () => {
  const occupant = await launch();
  assert.equal(await waitUntilReady(occupant.instance, serving(occupant.port), 15_000), true);
  const owned = checksByName(occupant.instance);
  assert.deepEqual(Object.keys(owned), ['process-alive', 'port-owned-by-this-run', 'process-is-this-runs-fixture']);
  assert.ok(Object.values(owned).every((check) => check.ok), JSON.stringify(owned));

  const listenPort = await freePort();
  const { instance } = await launch({ port: occupant.port, listenPort });
  assert.equal(await waitUntilReady(instance, serving(listenPort), 2_000), false);
  const checks = checksByName(instance);
  assert.equal(checks['process-alive'].ok, true);
  assert.equal(checks['process-is-this-runs-fixture'].ok, true);
  assert.equal(checks['port-owned-by-this-run'].ok, false);
  assert.equal(
    checks['port-owned-by-this-run'].detail,
    `port ${occupant.port} listeners [${occupant.instance.pid}], expected [${instance.pid}]`,
  );
});

const exitsWithin = async (pid, ms) => {
  const deadline = Date.now() + ms;
  while (alive(pid) && Date.now() < deadline) await new Promise((wake) => setTimeout(wake, 100));
  return !alive(pid);
};

const canListen = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });

test('stop kills the whole process tree and releases the port', async () => {
  const { dir, port, instance } = await launch({ child: true });
  assert.equal(await waitUntilReady(instance, serving(port), 15_000), true);
  const child = await childOf(instance);
  assert.ok(alive(instance.pid) && alive(child));
  assert.equal(await canListen(port), false);

  const result = await stop(dir);
  assert.equal(result.ok, true, result.detail);
  assert.equal(result.wasRunning, true);
  assert.equal(result.gone, true);
  assert.equal(alive(instance.pid), false);
  assert.equal(await exitsWithin(child, 5_000), true, `child ${child} survived stop`);
  assert.equal(await canListen(port), true);
});

test('stop refuses a recorded pid whose command line does not match and leaves that process alive', async () => {
  const run = await launch();
  const other = await launch();
  assert.equal(await waitUntilReady(run.instance, serving(run.port), 15_000), true);
  assert.equal(await waitUntilReady(other.instance, serving(other.port), 15_000), true);
  fs.writeFileSync(instancePath(run.dir), JSON.stringify({ ...run.instance, pid: other.instance.pid }));

  const result = await stop(run.dir);
  assert.equal(result.ok, false);
  assert.equal(result.gone, false);
  assert.equal(result.detail, `pid ${other.instance.pid} is alive but is not this run's fixture (pid reused?); not killing it`);
  assert.equal(alive(other.instance.pid), true);
  assert.equal(await serving(other.port)(), true);
});

test('stop fails when its port is still listened on after the process is gone', async () => {
  const occupant = await launch();
  assert.equal(await waitUntilReady(occupant.instance, serving(occupant.port), 15_000), true);
  const listenPort = await freePort();
  const { dir, instance } = await launch({ port: occupant.port, listenPort });
  assert.equal(await waitUntilReady(instance, serving(listenPort), 2_000), false);

  const result = await stop(dir);
  assert.equal(result.ok, false);
  assert.equal(result.gone, true);
  assert.equal(result.detail, `port ${occupant.port} still held by ${occupant.instance.pid}`);
  assert.equal(alive(instance.pid), false);
  assert.equal(alive(occupant.instance.pid), true);
});

test('stop on an already-stopped run succeeds', async () => {
  const { dir, port, instance } = await launch();
  assert.equal(await waitUntilReady(instance, serving(port), 15_000), true);
  assert.equal((await stop(dir)).ok, true);

  const again = await stop(dir);
  assert.deepEqual(
    { ok: again.ok, wasRunning: again.wasRunning, gone: again.gone, killOutput: again.killOutput },
    { ok: true, wasRunning: false, gone: true, killOutput: undefined },
  );
});
