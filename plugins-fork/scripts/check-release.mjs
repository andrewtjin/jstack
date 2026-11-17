#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

const checks = [
  'node scripts/generate-pstack-harness-trees.mjs --check',
  'node scripts/check-pstack-links.mjs',
  'node scripts/check-pstack-docs.mjs',
  'claude plugin validate .',
  'claude plugin validate harness/pstack/claude-code',
];

for (const check of checks) {
  if (spawnSync(check, { cwd: repositoryRoot, shell: true, stdio: 'inherit' }).status === 0) continue;
  console.error(`check-release: failed: ${check}`);
  process.exit(1);
}
console.log(`check-release: ${checks.length} checks passed`);
