import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createRun, freePort, readInstance, start, waitUntilReady } from '../index.mjs';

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

const launch = async ({ child = false, listenPort } = {}) => {
  const { runId, dir } = createRun(runsDir);
  const port = await freePort();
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
