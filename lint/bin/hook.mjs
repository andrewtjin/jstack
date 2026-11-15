#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cliPath = fileURLToPath(new URL('./diff-lint.mjs', import.meta.url));

const lintArgumentsByHook = {
  'pre-commit': () => ['--staged'],
  'commit-msg': ([messageFile]) => ['--message-file', messageFile],
};

const [hookName, ...hookArguments] = process.argv.slice(2);
const lintArguments = lintArgumentsByHook[hookName];
if (!lintArguments) {
  console.error(`diff-lint: commit blocked because "${hookName}" is not a hook this tool supports.`);
  process.exit(1);
}

const lint = spawnSync(process.execPath, [cliPath, ...lintArguments(hookArguments)], { stdio: 'inherit' });
if (lint.status === 0) process.exit(0);

console.error(
  lint.status === 1
    ? 'diff-lint: commit blocked. Fix the lines listed above and commit again.'
    : 'diff-lint: commit blocked because the linter itself failed. This is a tooling fault, not a fault in the change. Report it; do not bypass the hook.',
);
process.exit(1);
