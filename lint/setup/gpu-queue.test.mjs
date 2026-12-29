import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core, loadSetup } from '../src/setup.mjs';
import { allowed, assertAsks, bash, hook } from './run-hook.mjs';

const reason = /Other sessions wait in the same GPU queue, so its order and its pauses are yours to decide\.$/;

test('a change to the order or the pauses of the GPU queue asks', () => {
  for (const command of ['gpu first 3', 'gpu.exe first 3', 'C:/Users/x/.cargo/bin/gpu.exe pause --stop', 'gpu pause', 'cd /tmp && gpu resume', 'id=3; gpu first $id']) assertAsks(bash(command), reason, command);
  assertAsks(hook('PowerShell', { command: '& "C:\\Users\\x\\.cargo\\bin\\gpu.exe" first 3' }), reason);
});

test('the question says which change to the GPU queue the command makes', () => {
  assertAsks(bash('gpu first 3'), /^outward-action: this command moves a job to the front of the GPU queue\. Other sessions/);
  assertAsks(bash('gpu pause'), /^outward-action: this command pauses the GPU queue\. Other sessions/);
  assertAsks(bash('gpu resume'), /^outward-action: this command resumes the GPU queue\. Other sessions/);
});

test('queueing, following and cancelling a GPU job does not ask', () => {
  for (const command of ['gpu status', 'gpu wait 3', 'gpu cancel 3', 'gpu run --name first --mins 5 -- python train.py', 'gpu run --name a --mins 5 -- first pause', 'docker pause web', 'echo resume']) assert.deepEqual(bash(command), allowed, command);
});

test('the core rules run beside it: this setup is the core with the GPU queue rule added and only the RunPod rule changed', async () => {
  delete process.env.JSTACK_SETUP;
  const { outwardAction: { gpuQueue, billableRunpod, ...coreRules }, ...otherParts } = await loadSetup();
  const { billableRunpod: strict, ...coreRulesKept } = core.outwardAction;
  assert.deepEqual({ ...otherParts, outwardAction: coreRules }, { ...core, outwardAction: coreRulesKept });
  assert.deepEqual(Object.keys(billableRunpod), Object.keys(strict));
  assert.deepEqual(Object.keys(gpuQueue), ['asks']);
  assertAsks(bash('gpu pause && git push --force origin main'), /pauses the GPU queue and overwrites or deletes history on a remote\. Other sessions.*What cannot be undone on GitHub needs your word\.$/);
});
