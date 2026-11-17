#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cliPath = fileURLToPath(new URL('./diff-lint.mjs', import.meta.url));

const lintArgumentsByHook = {
  'pre-commit': () => ['--staged'],
  'commit-msg': ([messageFile]) => ['--message-file', messageFile],
  'pre-push': ([remote]) => ['--pre-push', remote],
};

const [hookName, ...hookArguments] = process.argv.slice(2);
const lintArguments = lintArgumentsByHook[hookName];
if (!lintArguments) {
  console.error(`diff-lint: commit blocked because "${hookName}" is not a hook this tool supports.`);
  process.exit(1);
}

const action = hookName === 'pre-push' ? 'push' : 'commit';

const blockedByStatus = {
  1: `diff-lint: ${action} blocked. Fix the lines listed above and ${action} again.`,
  other: `diff-lint: ${action} blocked because the linter itself failed. This is a tooling fault, not a fault in the change. Report it; do not bypass the hook.`,
};

const env = { DIFF_LINT_LOG: join(homedir(), '.jstack-log', 'lint.jsonl'), ...process.env };
const lint = spawnSync(process.execPath, [cliPath, ...lintArguments(hookArguments)], { env, encoding: 'utf8', maxBuffer: Infinity, stdio: ['inherit', 'pipe', 'pipe'] });
// The linter's output is captured so a reader that stops listening cannot change the verdict.
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
process.stdout.write(lint.stdout ?? '');
process.stderr.write(lint.stderr ?? '');
if (lint.status !== 0) process.stderr.write(`${blockedByStatus[lint.status] ?? blockedByStatus.other}\n`);
process.exitCode = lint.status === 0 ? 0 : 1;
