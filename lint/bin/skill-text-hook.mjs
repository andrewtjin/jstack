#!/usr/bin/env node
import { runClaudeHook } from '../src/claude-hook.mjs';

await runClaudeHook('skill-text', async () => (await import('../src/skill-text.mjs')).skillEditVerdict);
