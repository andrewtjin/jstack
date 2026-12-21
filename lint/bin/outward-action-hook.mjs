#!/usr/bin/env node
import { runClaudeHook } from '../src/claude-hook.mjs';

await runClaudeHook('outward-action', async () => (await import('../src/outward-action.mjs')).outwardActionVerdict);
