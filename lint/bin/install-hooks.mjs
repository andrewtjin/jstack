#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const usage = [
  'Usage: node bin/install-hooks.mjs [--remove] <repo> [<repo> ...]',
  '',
  'Installs pre-commit and commit-msg hooks that run diff-lint on every commit in each repository,',
  'and a pre-push hook that checks outgoing commits for no-ai-attribution, since rebase, am and cherry-pick skip the commit hooks.',
  'Linked worktrees share the hooks of their main repository.',
  'A hook this tool did not write is never overwritten or removed; it is reported and the exit code is 1.',
  'A hook counts as written by this tool only if it is exactly the two lines this tool writes, from any install location.',
  '--remove deletes the hooks this tool installed.',
].join('\n');

const hookNames = ['pre-commit', 'commit-msg', 'pre-push'];
const hookRunnerPath = fileURLToPath(new URL('./hook.mjs', import.meta.url)).replaceAll('\\', '/');
function hookScript(hookName, runnerPath = hookRunnerPath) {
  return `#!/bin/sh\nexec node "${runnerPath}" ${hookName} "$@"\n`;
}

function writtenByThisTool(hookName, content) {
  const runnerPath = content.match(/^#!\/bin\/sh\nexec node "([^"\n]*\/lint\/bin\/hook\.mjs)" /)?.[1];
  return runnerPath !== undefined && content === hookScript(hookName, runnerPath);
}

function hooksDirectory(repo) {
  if (!existsSync(repo)) throw new Error(`repository path does not exist: ${repo}`);
  const result = spawnSync('git', ['-C', repo, 'rev-parse', '--git-path', 'hooks'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`not a git repository: ${repo}`);
  const path = result.stdout.trim();
  return isAbsolute(path) ? path : resolve(repo, path);
}

function applyTo(repo, remove) {
  const directory = hooksDirectory(repo);
  mkdirSync(directory, { recursive: true });
  let skipped = 0;
  for (const hookName of hookNames) {
    const path = join(directory, hookName);
    const exists = existsSync(path);
    if (exists && !writtenByThisTool(hookName, readFileSync(path, 'utf8'))) {
      skipped += 1;
      console.log(`${repo}: ${hookName}: skipped, an existing hook was not written by this tool`);
    } else if (remove) {
      if (exists) rmSync(path);
      console.log(`${repo}: ${hookName}: ${exists ? 'removed' : 'was not installed'}`);
    } else {
      writeFileSync(path, hookScript(hookName), { mode: 0o755 });
      console.log(`${repo}: ${hookName}: installed`);
    }
  }
  return skipped;
}

function main(args) {
  if (args.includes('--help')) {
    console.log(usage);
    return 0;
  }
  const remove = args.includes('--remove');
  const repos = args.filter((arg) => arg !== '--remove');
  if (repos.length === 0) {
    console.error(usage);
    return 2;
  }
  const skipped = repos.reduce((count, repo) => count + applyTo(repo, remove), 0);
  return skipped === 0 ? 0 : 1;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  console.error(`install-hooks: error: ${error.message}`);
  process.exit(2);
}
