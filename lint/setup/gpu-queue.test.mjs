import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { core, loadSetup } from '../src/setup.mjs';

const hookPath = fileURLToPath(new URL('../bin/outward-action-hook.mjs', import.meta.url));

// These tests judge the setup in this folder, so one named from outside is put aside.
const { JSTACK_SETUP: _elsewhere, ...thisCheckout } = process.env;

const allowed = { code: 0, stderr: '', stdout: '' };

const reason = /Other sessions wait in the same GPU queue, so its order and its pauses are yours to decide\.$/;

function hook(tool_name, command) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input: { command }, cwd: process.cwd() });
  const run = spawnSync(process.execPath, [hookPath], { input, encoding: 'utf8', env: thisCheckout });
  return { code: run.status, stderr: run.stderr, stdout: run.stdout };
}

function bash(command) {
  return hook('Bash', command);
}

function assertAsks(run, pattern, label) {
  assert.deepEqual([run.code, run.stderr], [0, ''], label);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(run.stdout).hookSpecificOutput;
  assert.equal(permissionDecision, 'ask', label);
  assert.match(permissionDecisionReason, pattern, label);
}

test('a change to the order or the pauses of the GPU queue asks', () => {
  for (const command of ['gpu first 3', 'gpu.exe first 3', 'C:/Users/x/.cargo/bin/gpu.exe pause --stop', 'gpu pause', 'cd /tmp && gpu resume', 'id=3; gpu first $id']) assertAsks(bash(command), reason, command);
  assertAsks(hook('PowerShell', '& "C:\\Users\\x\\.cargo\\bin\\gpu.exe" first 3'), reason);
});

test('the question says which change to the GPU queue the command makes', () => {
  assertAsks(bash('gpu first 3'), /^outward-action: this command moves a job to the front of the GPU queue\. Other sessions/);
  assertAsks(bash('gpu pause'), /^outward-action: this command pauses the GPU queue\. Other sessions/);
  assertAsks(bash('gpu resume'), /^outward-action: this command resumes the GPU queue\. Other sessions/);
});

test('queueing, following and cancelling a GPU job does not ask', () => {
  for (const command of ['gpu status', 'gpu wait 3', 'gpu cancel 3', 'gpu run --name first --mins 5 -- python train.py', 'gpu run --name a --mins 5 -- first pause', 'docker pause web', 'echo resume']) assert.deepEqual(bash(command), allowed, command);
});

test('the core rules run beside it: this setup is the core with the GPU queue rule added and nothing taken away', async () => {
  delete process.env.JSTACK_SETUP;
  const { outwardAction: { gpuQueue, ...coreRules }, ...otherParts } = await loadSetup();
  assert.deepEqual({ ...otherParts, outwardAction: coreRules }, core);
  assert.deepEqual(Object.keys(gpuQueue), ['asks']);
  assertAsks(bash('gpu pause && git push --force origin main'), /pauses the GPU queue and overwrites or deletes history on a remote\. Other sessions.*What cannot be undone on GitHub needs your word\.$/);
});
