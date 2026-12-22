#!/usr/bin/env node
import { runClaudeHook } from '../src/claude-hook.mjs';

await runClaudeHook('outward-action', async () => {
  const [{ outwardActionCheck }, { loadSetup }] = await Promise.all([import('../src/outward-action.mjs'), import('../src/setup.mjs')]);
  return outwardActionCheck((await loadSetup()).outwardAction);
});
