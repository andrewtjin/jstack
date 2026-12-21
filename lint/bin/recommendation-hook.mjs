#!/usr/bin/env node
import { runClaudeHook } from '../src/claude-hook.mjs';

await runClaudeHook('recommendation', async () => (await import('../src/recommendation.mjs')).questionVerdict);
