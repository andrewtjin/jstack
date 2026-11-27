#!/usr/bin/env node
import { readFileSync } from 'node:fs';

let blocked;
try {
  const { blockedDispatch } = await import('../src/agent-model.mjs');
  const call = JSON.parse(readFileSync(0, 'utf8'));
  if (typeof call?.tool_name !== 'string') throw new Error('the hook input names no tool');
  blocked = await blockedDispatch(call.tool_name, call.tool_input, call.cwd ?? process.cwd());
} catch (error) {
  blocked = `agent-model: call blocked because the check itself failed (${error.message}). This is a tooling fault, not a fault in the call. Report it; do not bypass the hook.`;
}
if (blocked) {
  process.stderr.write(`${blocked}\n`);
  process.exitCode = 2;
}
