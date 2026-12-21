#!/usr/bin/env node
import { runClaudeHook } from '../src/claude-hook.mjs';

await runClaudeHook('agent-model', async () => (await import('../src/agent-model.mjs')).dispatchVerdict);
