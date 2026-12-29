import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const hookPath = fileURLToPath(new URL('../bin/outward-action-hook.mjs', import.meta.url));

// These tests judge the setup in this folder, so one named from outside is put aside.
const { JSTACK_SETUP: _elsewhere, ...thisCheckout } = process.env;

export const allowed = { code: 0, stderr: '', stdout: '' };

export function hook(tool_name, tool_input) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: process.cwd() });
  const run = spawnSync(process.execPath, [hookPath], { input, encoding: 'utf8', env: thisCheckout });
  return { code: run.status, stderr: run.stderr, stdout: run.stdout };
}

export function bash(command) {
  return hook('Bash', { command });
}

export function assertAsks(run, pattern, label) {
  assert.deepEqual([run.code, run.stderr], [0, ''], label);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(run.stdout).hookSpecificOutput;
  assert.equal(permissionDecision, 'ask', label);
  assert.match(permissionDecisionReason, pattern, label);
}
