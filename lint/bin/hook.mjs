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

const blockedByStatus = {
  1: 'diff-lint: commit blocked. Fix the lines listed above and commit again.',
  other: 'diff-lint: commit blocked because the linter itself failed. This is a tooling fault, not a fault in the change. Report it; do not bypass the hook.',
};

const lint = spawnSync(process.execPath, [cliPath, ...lintArguments(hookArguments)], { encoding: 'utf8', maxBuffer: Infinity });
// The linter's output is captured so a reader that stops listening cannot change the verdict.
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
process.stdout.write(lint.stdout ?? '');
process.stderr.write(lint.stderr ?? '');
if (lint.status !== 0) process.stderr.write(`${blockedByStatus[lint.status] ?? blockedByStatus.other}\n`);
process.exitCode = lint.status === 0 ? 0 : 1;
