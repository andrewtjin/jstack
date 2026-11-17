import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedGitEnv, makeRepo } from './helpers.mjs';

const installerPath = fileURLToPath(new URL('../bin/install-hooks.mjs', import.meta.url));

function install(...args) {
  const result = spawnSync(process.execPath, [installerPath, ...args], { env: isolatedGitEnv, encoding: 'utf8' });
  return { code: result.status, output: result.stdout + result.stderr };
}

function tryCommit(directory, message) {
  const git = (...args) => spawnSync('git', args, { cwd: directory, env: isolatedGitEnv, encoding: 'utf8' });
  git('add', '-A');
  const result = git('commit', '-m', message);
  return { code: result.status, output: result.stdout + result.stderr };
}

function commitCount(repo) {
  return repo.git('rev-list', '--count', 'HEAD').trim();
}

function repoWithBaseCommit(t) {
  const repo = makeRepo(t);
  repo.write('a.ts', 'export const a = 1;\n');
  repo.commitAll('base');
  return repo;
}

function repoWithHooks(t) {
  const repo = repoWithBaseCommit(t);
  const installed = install(repo.root);
  assert.equal(installed.code, 0, installed.output);
  return repo;
}

test('hooks: a commit that adds a comment is rejected with the rule and line named', (t) => {
  const repo = repoWithHooks(t);
  repo.write('a.ts', 'export const a = 1;\nexport const b = 2; /** tail */\n');
  const commit = tryCommit(repo.root, 'add b');
  assert.notEqual(commit.code, 0, 'the commit should be blocked');
  assert.match(commit.output, /a\.ts:2: terse-comments/);
  assert.equal(commitCount(repo), '1', 'no commit should have been created');
});

test('hooks: a clean commit goes through', (t) => {
  const repo = repoWithHooks(t);
  repo.write('a.ts', 'export const a = 1;\nexport const b = 2;\n');
  const commit = tryCommit(repo.root, 'add b');
  assert.equal(commit.code, 0, commit.output);
  assert.equal(commitCount(repo), '2', 'the commit should exist');
});

test('hooks: a clean commit goes through when whatever was reading its output has gone away', async (t) => {
  const repo = repoWithHooks(t);
  repo.write('a.ts', 'export const a = 1;\nexport const b = 2;\n');
  repo.git('add', '-A');
  const commit = spawn('git', ['commit', '-q', '-m', 'add b'], { cwd: repo.root, env: isolatedGitEnv });
  commit.stdout.destroy();
  commit.stderr.destroy();
  await once(commit, 'exit');
  assert.equal(commitCount(repo), '2', 'the verdict must not depend on the output being read');
});

test('hooks: a commit message with an attribution trailer is rejected', (t) => {
  const repo = repoWithHooks(t);
  repo.write('b.ts', 'export const b = 2;\n');
  const commit = tryCommit(repo.root, 'add b\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  assert.notEqual(commit.code, 0, 'the commit should be blocked');
  assert.match(commit.output, /no-ai-attribution/);
  assert.equal(commitCount(repo), '1', 'no commit should have been created');
});

test('hooks: an attribution line starting with # in a -m message is rejected, because git keeps it', (t) => {
  const repo = repoWithHooks(t);
  repo.write('b.ts', 'export const b = 2;\n');
  repo.git('add', '-A');
  const commit = spawnSync('git', ['commit', '-m', 'fix', '-m', '# Co-Authored-By: Claude <noreply@anthropic.com>'], { cwd: repo.root, env: isolatedGitEnv, encoding: 'utf8' });
  assert.notEqual(commit.status, 0, 'the commit should be blocked');
  assert.match(commit.stdout + commit.stderr, /COMMIT_EDITMSG:3: no-ai-attribution/);
  assert.equal(commitCount(repo), '1', 'no commit should have been created');
});

test('hooks: a message with a scissors line passes the hook, and --range then catches what git stored below it', (t) => {
  const repo = repoWithHooks(t);
  const base = repo.git('rev-parse', 'HEAD').trim();
  repo.write('b.ts', 'export const b = 2;\n');
  repo.git('add', '-A');
  const messagePath = join(repo.root, '.git', 'message.txt');
  writeFileSync(messagePath, 'fix\n\n# ------------------------ >8 ------------------------\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  const commit = spawnSync('git', ['commit', '-F', messagePath], { cwd: repo.root, env: isolatedGitEnv, encoding: 'utf8' });
  assert.equal(commit.status, 0, commit.stdout + commit.stderr);
  const checked = repo.run('--range', `${base}..HEAD`);
  assert.equal(checked.code, 1);
  assert.match(checked.stdout, /:COMMIT_MSG:4: no-ai-attribution/);
});

test('hooks: a commit that turns a file into a symlink goes through', (t) => {
  const repo = repoWithHooks(t);
  writeFileSync(join(repo.root, '.git', 'link-target'), 'target.txt');
  const blob = repo.git('hash-object', '-w', '.git/link-target').trim();
  repo.git('update-index', '--cacheinfo', `120000,${blob},a.ts`);
  const commit = spawnSync('git', ['commit', '-m', 'make a a symlink'], { cwd: repo.root, env: isolatedGitEnv, encoding: 'utf8' });
  assert.equal(commit.status, 0, commit.stdout + commit.stderr);
  assert.equal(commitCount(repo), '2', 'the commit should exist');
});

test('hooks: a commit made in a linked worktree is covered by the main install', (t) => {
  const repo = repoWithHooks(t);
  const worktree = `${repo.root} linked`;
  t.after(() => rmSync(worktree, { recursive: true, force: true }));
  repo.git('worktree', 'add', '-q', '-b', 'side', worktree);
  writeFileSync(join(worktree, 'a.ts'), 'export const a = 1;\nexport const c = 3; /** tail */\n');
  const commit = tryCommit(worktree, 'add c');
  assert.notEqual(commit.code, 0, 'the commit should be blocked');
  assert.match(commit.output, /a\.ts:2: terse-comments/);
});

test('hooks: a hook this tool did not write is left alone and reported', (t) => {
  const repo = repoWithBaseCommit(t);
  const foreignHook = join(repo.root, '.git', 'hooks', 'pre-commit');
  writeFileSync(foreignHook, '#!/bin/sh\nexit 0\n');
  const installed = install(repo.root);
  assert.equal(installed.code, 1, 'a skipped hook should make the installer exit 1');
  assert.match(installed.output, /pre-commit: skipped/);
  assert.equal(readFileSync(foreignHook, 'utf8'), '#!/bin/sh\nexit 0\n', 'the foreign hook should be untouched');
  assert.ok(existsSync(join(repo.root, '.git', 'hooks', 'commit-msg')), 'the other hook should still be installed');
});

test('hooks: a foreign hook that ends by exec-ing another tool\'s hook.mjs is neither overwritten nor removed', (t) => {
  const repo = repoWithBaseCommit(t);
  const foreignHook = join(repo.root, '.git', 'hooks', 'pre-commit');
  const foreign = '#!/bin/sh\n./scripts/own-scan.sh || exit 1\nexec node "/opt/other-tool/bin/hook.mjs" pre-commit "$@"\n';
  writeFileSync(foreignHook, foreign);
  const installed = install(repo.root);
  assert.equal(installed.code, 1, installed.output);
  assert.match(installed.output, /pre-commit: skipped/);
  assert.equal(readFileSync(foreignHook, 'utf8'), foreign, 'install must leave it untouched');
  const removed = install('--remove', repo.root);
  assert.equal(removed.code, 1, removed.output);
  assert.equal(readFileSync(foreignHook, 'utf8'), foreign, 'remove must leave it untouched');
});

test('hooks: a hook this tool wrote from another install location is recognised, replaced and removed', (t) => {
  const repo = repoWithBaseCommit(t);
  const hook = join(repo.root, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexec node "C:/Users/someone/.jstack/lint/bin/hook.mjs" pre-commit "$@"\n');
  const installed = install(repo.root);
  assert.equal(installed.code, 0, installed.output);
  const hookRunnerPath = fileURLToPath(new URL('../bin/hook.mjs', import.meta.url)).replaceAll('\\', '/');
  assert.equal(readFileSync(hook, 'utf8'), `#!/bin/sh\nexec node "${hookRunnerPath}" pre-commit "$@"\n`);
  writeFileSync(hook, '#!/bin/sh\nexec node "/home/someone/tools/lint/bin/hook.mjs" pre-commit "$@"\n');
  const removed = install('--remove', repo.root);
  assert.equal(removed.code, 0, removed.output);
  assert.ok(!existsSync(hook), 'the old install must be removed');
});

test('hooks: remove deletes the installed hooks so commits are unchecked again', (t) => {
  const repo = repoWithHooks(t);
  const removed = install('--remove', repo.root);
  assert.equal(removed.code, 0, removed.output);
  assert.ok(!existsSync(join(repo.root, '.git', 'hooks', 'pre-commit')), 'pre-commit should be gone');
  repo.write('a.ts', 'export const a = 1;\nexport const b = 2; /** tail */\n');
  assert.equal(tryCommit(repo.root, 'add b').code, 0, 'with hooks removed the commit is not checked');
});

test('hooks: a path that is not a repository exits 2', () => {
  const result = install(join(fileURLToPath(new URL('.', import.meta.url)), 'no such repo'));
  assert.equal(result.code, 2, result.output);
});

const credit = 'Co-Authored-By: Claude <noreply@anthropic.com>';

function repoWithRemote(t) {
  const repo = repoWithHooks(t);
  const remote = mkdtempSync(join(tmpdir(), 'diff lint remote '));
  t.after(() => rmSync(remote, { recursive: true, force: true }));
  const inRemote = (...args) => spawnSync('git', args, { cwd: remote, env: isolatedGitEnv, encoding: 'utf8' });
  inRemote('init', '-q', '--bare', '-b', 'main');
  repo.git('remote', 'add', 'origin', remote);
  const push = (...args) => {
    const result = spawnSync('git', ['push', 'origin', ...args], { cwd: repo.root, env: isolatedGitEnv, encoding: 'utf8' });
    return { code: result.status, output: result.stdout + result.stderr };
  };
  const remoteHead = (branch) => inRemote('rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).stdout.trim();
  const commitUnchecked = (message) => {
    repo.git('add', '-A');
    repo.git('commit', '-q', '--no-verify', '-m', message);
    return repo.git('rev-parse', 'HEAD').trim();
  };
  return { ...repo, push, remoteHead, commitUnchecked };
}

test('pre-push: install adds the hook, a clean push goes through and remove deletes the hook', (t) => {
  const repo = repoWithRemote(t);
  const hook = join(repo.root, '.git', 'hooks', 'pre-push');
  assert.ok(existsSync(hook), 'pre-push should be installed');
  repo.write('b.ts', 'export const b = 2;\n');
  const head = repo.commitAll('add b');
  const pushed = repo.push('main');
  assert.equal(pushed.code, 0, pushed.output);
  assert.equal(repo.remoteHead('main'), head);
  assert.equal(install('--remove', repo.root).code, 0);
  assert.ok(!existsSync(hook), 'pre-push should be removed');
});

test('pre-push: a --no-verify commit with attribution in its message is rejected, naming the commit and line', (t) => {
  const repo = repoWithRemote(t);
  assert.equal(repo.push('main').code, 0);
  const before = repo.remoteHead('main');
  repo.write('b.ts', 'export const b = 2;\n');
  const bad = repo.commitUnchecked(`add b\n\n# ${credit}`);
  const pushed = repo.push('main');
  assert.notEqual(pushed.code, 0, 'the push should be blocked');
  assert.match(pushed.output, new RegExp(`${bad.slice(0, 7)}:COMMIT_MSG:3: no-ai-attribution`));
  assert.match(pushed.output, /push blocked/);
  assert.equal(repo.remoteHead('main'), before, 'the remote ref must not move');
});

test('pre-push: a commit made by git am with attribution in an added line is rejected', (t) => {
  const repo = repoWithRemote(t);
  assert.equal(repo.push('main').code, 0);
  const before = repo.remoteHead('main');
  repo.git('checkout', '-q', '-b', 'elsewhere');
  repo.write('credits.txt', `thanks\n${credit}\n`);
  repo.commitUnchecked('add credits');
  repo.write('.git/credits.patch', repo.git('format-patch', '-1', '--stdout'));
  repo.git('checkout', '-q', 'main');
  repo.git('am', '-q', '.git/credits.patch');
  const applied = repo.git('rev-parse', 'HEAD').trim();
  const pushed = repo.push('main');
  assert.notEqual(pushed.code, 0, 'the push should be blocked');
  assert.match(pushed.output, new RegExp(`${applied.slice(0, 7)}:credits.txt:2: no-ai-attribution`));
  assert.equal(repo.remoteHead('main'), before, 'the remote ref must not move');
});

test('pre-push: only no-ai-attribution is checked, honouring the commit\'s own attributionAllow', (t) => {
  const repo = repoWithRemote(t);
  repo.write('.diff-lint.json', JSON.stringify({ attributionAllow: ['test/**'] }));
  repo.write('test/quote.txt', `${credit}\n`);
  repo.write('NOTES.md', '# notes\n');
  repo.write('c.ts', '/** doc */\nexport const c = 3;\n');
  repo.commitUnchecked('add quotes, notes and c');
  const pushed = repo.push('main');
  assert.equal(pushed.code, 0, pushed.output);
});

test('pre-push: commits the remote already has are not checked again', (t) => {
  const repo = repoWithRemote(t);
  repo.write('b.ts', 'export const b = 2;\n');
  repo.commitUnchecked(`add b\n\n${credit}`);
  assert.equal(repo.push('--no-verify', 'main').code, 0);
  repo.write('c.ts', 'export const c = 3;\n');
  const head = repo.commitAll('add c');
  const pushed = repo.push('main');
  assert.equal(pushed.code, 0, pushed.output);
  assert.equal(repo.remoteHead('main'), head);
});

test('pre-push: a new branch is checked only for the commits the remote lacks', (t) => {
  const repo = repoWithRemote(t);
  repo.write('b.ts', 'export const b = 2;\n');
  const old = repo.commitUnchecked(`add b\n\n${credit}`);
  assert.equal(repo.push('--no-verify', 'main').code, 0);
  repo.git('checkout', '-q', '-b', 'feature');
  repo.write('c.ts', 'export const c = 3;\n');
  repo.commitAll('add c');
  const clean = repo.push('feature');
  assert.equal(clean.code, 0, clean.output);
  repo.git('checkout', '-q', '-b', 'tainted');
  repo.write('d.ts', 'export const d = 4;\n');
  const bad = repo.commitUnchecked(`add d\n\n${credit}`);
  const pushed = repo.push('tainted');
  assert.notEqual(pushed.code, 0, 'the push should be blocked');
  assert.match(pushed.output, new RegExp(`${bad.slice(0, 7)}:COMMIT_MSG:3: no-ai-attribution`));
  assert.doesNotMatch(pushed.output, new RegExp(old.slice(0, 7)));
  assert.equal(repo.remoteHead('tainted'), '', 'the branch must not be created');
});

test('pre-push: a push that deletes a ref checks nothing', (t) => {
  const repo = repoWithRemote(t);
  repo.git('checkout', '-q', '-b', 'tainted');
  repo.write('d.ts', 'export const d = 4;\n');
  repo.commitUnchecked(`add d\n\n${credit}`);
  assert.equal(repo.push('--no-verify', 'tainted').code, 0);
  const deleted = repo.push('--delete', 'tainted');
  assert.equal(deleted.code, 0, deleted.output);
  assert.equal(repo.remoteHead('tainted'), '');
});

test('hooks: the commit hooks log their runs where DIFF_LINT_LOG points', (t) => {
  const repo = repoWithHooks(t);
  const log = join(repo.root, '.git', 'lint.jsonl');
  repo.write('a.ts', 'export const a = 1;\nexport const b = 2;\n');
  const git = (...args) => spawnSync('git', args, { cwd: repo.root, env: { ...isolatedGitEnv, DIFF_LINT_LOG: log }, encoding: 'utf8' });
  git('add', '-A');
  assert.equal(git('commit', '-m', 'add b').status, 0);
  const modes = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line).mode);
  assert.deepEqual(modes, ['staged', 'message-file']);
});
