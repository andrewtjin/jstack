#!/usr/bin/env node
import { runClaudeHook } from '../src/claude-hook.mjs';

await runClaudeHook('agent-model', async () => {
  const [{ dispatchCheck }, { loadSetup }] = await Promise.all([import('../src/agent-model.mjs'), import('../src/setup.mjs')]);
  return dispatchCheck((await loadSetup()).modelsThatNeedAGo);
});
