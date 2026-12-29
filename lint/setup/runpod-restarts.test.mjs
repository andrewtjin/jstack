import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowed, assertAsks, bash, hook } from './run-hook.mjs';

const billable = /starts billable RunPod compute\. .*hourly price/;

function runpod(tool, tool_input) {
  return hook(`mcp__plugin_runpod_runpod__${tool}`, tool_input);
}

test('starting or resuming a pod that already exists is not put to the user', () => {
  assert.deepEqual(runpod('pod-action', { id: 'p1', body: { action: 'start' } }), allowed);
  for (const command of ['runpodctl start pod p1', 'runpodctl resume pod p1', 'runpodctl pod start p1', 'runpodctl.exe pod resume p1', 'cd /tmp && runpodctl start pod p1']) assert.deepEqual(bash(command), allowed, command);
});

test('creating RunPod compute is still put to the user', () => {
  for (const tool of ['create-pod', 'create-endpoint', 'create-cluster', 'create-network-volume', 'create-global-volume', 'deploy-hub-repo']) assertAsks(runpod(tool, { body: {} }), billable, tool);
  for (const command of ['runpodctl create pod --gpuType "RTX 4090"', 'runpodctl pod create --name x', 'runpodctl deploy owner/worker']) assertAsks(bash(command), billable, command);
});

test('a create is put to the user even when a restart word or a restart sits beside it', () => {
  for (const command of ['runpodctl create pod start', 'runpodctl pod create resume', 'runpodctl start create', 'runpodctl deploy start', 'runpodctl start pod p1 && runpodctl create pod --name y']) assertAsks(bash(command), billable, command);
});
