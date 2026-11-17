import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, runCli } from './helpers.mjs';

const violationLine = /^(.+):(\d+): ([a-z-]+): (.+)$/;

function violationsOf(stdout) {
  return stdout.split('\n').filter((line) => violationLine.test(line)).map((line) => {
    const [, path, lineNumber, rule] = line.match(violationLine);
    return `${path}:${lineNumber}:${rule}`;
  });
}

test('--help prints usage for every flag and exits 0', () => {
  const { code, stdout } = runCli(['--help']);
  assert.equal(code, 0);
  for (const flag of ['--staged', '--worktree', '--range', '--repo', '--json', '--message-file', '--pre-push']) {
    assert.ok(stdout.includes(flag), `help must document ${flag}`);
  }
});

test('usage errors exit 2', () => {
  assert.equal(runCli(['--bogus']).code, 2, 'unknown flag');
  assert.equal(runCli(['--staged', '--worktree']).code, 2, 'two modes');
  assert.equal(runCli(['--range']).code, 2, 'range without a value');
  assert.equal(runCli(['--range', 'main']).code, 2, 'range without ..');
  assert.equal(runCli(['--message-file']).code, 2, 'message file without a value');
});

test('a non-existent --repo is an internal error, exit 2, never a clean summary', (t) => {
  const { code, stdout, stderr } = runCli(['--staged', '--repo', join(process.cwd(), 'no such repo here')]);
  assert.equal(code, 2);
  assert.match(stderr, /diff-lint: error:/);
  assert.doesNotMatch(stdout, /violation/);
});

test('a directory that is not a git repository exits 2', (t) => {
  const repo = makeRepo(t);
  const plain = join(repo.root, '.git', 'not-a-worktree');
  mkdirSync(plain);
  assert.equal(runCli(['--staged', '--repo', plain]).code, 2);
});

test('--staged checks the index against HEAD and ignores unstaged edits', (t) => {
  const repo = makeRepo(t);
  repo.write('src/a.ts', 'const a = 1;\n');
  repo.commitAll('base');
  repo.write('src/a.ts', 'const a = 1;\n/** staged doc */\n');
  repo.git('add', 'src/a.ts');
  repo.write('src/a.ts', 'const a = 1;\n/** staged doc */\n/** unstaged doc */\n');
  const { code, stdout } = repo.run('--staged');
  assert.equal(code, 1);
  assert.deepEqual(violationsOf(stdout), ['src/a.ts:2:terse-comments']);
});

test('--worktree checks staged, unstaged and untracked additions', (t) => {
  const repo = makeRepo(t);
  repo.write('src/a.ts', 'const a = 1;\n');
  repo.write('.gitignore', 'ignored.md\n');
  repo.commitAll('base');
  repo.write('src/a.ts', 'const a = 1;\n// staged comment\n');
  repo.git('add', 'src/a.ts');
  repo.write('src/a.ts', 'const a = 1;\n// staged comment\n// unstaged comment\n');
  repo.write('untracked dir/notes.md', '# notes\n');
  repo.write('ignored.md', '# ignored\n');
  const { code, stdout } = repo.run('--worktree');
  assert.equal(code, 1);
  assert.deepEqual(violationsOf(stdout).sort(), ['src/a.ts:2:terse-comments', 'src/a.ts:3:terse-comments', 'untracked dir/notes.md:1:no-new-markdown']);
});

test('the default mode is --worktree', (t) => {
  const repo = makeRepo(t);
  repo.write('a.ts', 'x();\n');
  repo.commitAll('base');
  repo.write('a.ts', 'x();\n/** c */\n');
  assert.deepEqual(violationsOf(repo.run().stdout), ['a.ts:2:terse-comments']);
});

test('a clean diff exits 0 and still prints the summary and both honesty lines', (t) => {
  const repo = makeRepo(t);
  repo.write('a.ts', 'x();\n');
  repo.commitAll('base');
  repo.write('a.ts', 'x();\ny();\n');
  const { code, stdout } = repo.run('--worktree');
  assert.equal(code, 0);
  assert.match(stdout, /^diff-lint: 0 violations, 1 changed file$/m);
  assert.match(stdout, /^not checked for comments: none$/m);
  assert.match(stdout, /^allowed directives added: 0$/m);
  assert.match(stdout, /^comments added: 0$/m);
});

test('the first commit of a repository with no HEAD can be checked', (t) => {
  const repo = makeRepo(t);
  repo.write('a.js', '/** c */\n');
  repo.git('add', '-A');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['a.js:1:terse-comments']);
});

test('an unchanged old comment next to an added code line does not fail end to end', (t) => {
  const repo = makeRepo(t);
  repo.write('a.ts', '// old comment\nconst old = 1;\n/*\n old block\n*/\n');
  repo.commitAll('base');
  repo.write('a.ts', '// old comment\nconst old = 1;\nconst added = 2;\n/*\n old block\n added inside block\n*/\n');
  assert.deepEqual(violationsOf(repo.run('--worktree').stdout), ['a.ts:6:terse-comments']);
});

test('a .rs file is reported as not checked for comments', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('src/main.rs', 'fn main() {} // c\n');
  const { code, stdout } = repo.run('--worktree');
  assert.equal(code, 0);
  assert.match(stdout, /^not checked for comments: \.rs \(1\)$/m);
});

test('allowed directives are counted on their own line', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('a.ts', '// @ts-expect-error\nx();\n');
  repo.write('b.py', 'import os  # noqa: F401\n');
  const { code, stdout } = repo.run('--worktree');
  assert.equal(code, 0);
  assert.match(stdout, /^allowed directives added: 2$/m);
});

test('--range checks every commit, including each commit message', (t) => {
  const repo = makeRepo(t);
  const base = repo.commitAll('base');
  repo.write('a.ts', 'x(); /** c */\n');
  const first = repo.commitAll('add a');
  repo.write('a.ts', 'x();\n');
  const second = repo.commitAll('fix Claude session attach\n\nClaude-Session: https://claude.ai/code/session_1');
  const { code, stdout } = repo.run('--range', `${base}..HEAD`);
  assert.equal(code, 1);
  assert.deepEqual(violationsOf(stdout), [
    `${first.slice(0, 7)}:a.ts:1:terse-comments`,
    `${second.slice(0, 7)}:COMMIT_MSG:3:no-ai-attribution`,
  ], 'a comment removed later still fails in the commit that added it');
  assert.match(stdout, /2 commits/);
});

test('--range with a bad revision exits 2', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  assert.equal(repo.run('--range', 'nope..HEAD').code, 2);
});

test('--message-file checks a commit message, including lines starting with #, since -m and -F keep them', (t) => {
  const repo = makeRepo(t);
  const messagePath = join(repo.root, 'MSG with space.txt');
  writeFileSync(messagePath, 'fix Claude session attach\n\n# Co-Authored-By: Claude <noreply@anthropic.com>\n');
  assert.deepEqual(violationsOf(runCli(['--message-file', messagePath]).stdout), [`${messagePath}:3:no-ai-attribution`]);
  writeFileSync(messagePath, 'subject\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  const { code, stdout } = runCli(['--message-file', messagePath]);
  assert.equal(code, 1);
  assert.deepEqual(violationsOf(stdout), [`${messagePath}:3:no-ai-attribution`]);
});

test('--message-file stops at the scissors line, so the diff git commit -v appends is not scanned', (t) => {
  const repo = makeRepo(t);
  const messagePath = join(repo.root, 'MSG.txt');
  writeFileSync(messagePath, 'subject\n\n# ------------------------ >8 ------------------------\n+Co-Authored-By: Claude <noreply@anthropic.com>\n');
  assert.equal(runCli(['--message-file', messagePath]).code, 0);
});

test('--range checks every line of a stored message: # lines and lines below a scissors line', (t) => {
  const repo = makeRepo(t);
  const base = repo.commitAll('base');
  const commented = repo.commitAll('fix\n\n# Co-Authored-By: Claude <noreply@anthropic.com>');
  const cut = repo.commitAll('fix\n\n# ------------------------ >8 ------------------------\nCo-Authored-By: Claude <noreply@anthropic.com>');
  assert.deepEqual(violationsOf(repo.run('--range', `${base}..HEAD`).stdout), [
    `${commented.slice(0, 7)}:COMMIT_MSG:3:no-ai-attribution`,
    `${cut.slice(0, 7)}:COMMIT_MSG:4:no-ai-attribution`,
  ]);
});

test('--message-file on a missing file exits 2', () => {
  assert.equal(runCli(['--message-file', 'no-such-message-file.txt']).code, 2);
});

test('attribution in any added text file is caught', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('notes.txt', 'ok\nGenerated with Claude Code\n');
  repo.write('main.rs', 'let s = "Co-Authored-By: Claude <noreply@anthropic.com>";\n');
  assert.deepEqual(violationsOf(repo.run('--worktree').stdout).sort(), ['main.rs:1:no-ai-attribution', 'notes.txt:2:no-ai-attribution']);
});

test('--json prints one object with the same findings', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('a.ts', '// @ts-check\nx(); /** c */\ny(); // terse\n');
  repo.write('b.rs', 'x\n');
  const { code, stdout } = repo.run('--worktree', '--json');
  assert.equal(code, 1);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.violations.map((v) => [v.path, v.line, v.rule]), [['a.ts', 2, 'terse-comments']]);
  assert.equal(typeof report.violations[0].message, 'string');
  assert.equal(report.changedFiles, 2);
  assert.deepEqual(report.notChecked, { '.rs': 1 });
  assert.equal(report.directivesAdded, 1);
  assert.equal(report.commentsAdded, 1);
  assert.deepEqual(report.warnings, []);
});

test('.diff-lint.json extends the markdown allowlist and changing it warns', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', JSON.stringify({ markdownAllow: ['docs/**'] }));
  repo.commitAll('base');
  repo.write('docs/deep/guide.md', '# guide\n');
  repo.write('notes.md', '# notes\n');
  const quiet = repo.run('--worktree');
  assert.deepEqual(violationsOf(quiet.stdout), ['notes.md:1:no-new-markdown']);
  assert.doesNotMatch(quiet.stdout, /^WARN/m);
  repo.write('.diff-lint.json', JSON.stringify({ markdownAllow: ['docs/**', '*.md'] }));
  const warned = repo.run('--worktree');
  assert.equal(warned.code, 0, 'a WARN alone does not fail');
  assert.match(warned.stdout, /^WARN: \.diff-lint\.json/m);
});

test('.diff-lint.json docCommentsAllow admits doc comments in matching files only', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', JSON.stringify({ docCommentsAllow: ['src/public/**'] }));
  repo.commitAll('base');
  repo.write('src/public/api.ts', '/** Returns the total. */\nexport const total = 1;\n');
  repo.write('src/internal.ts', '/** Returns the total. */\nexport const total = 1;\n');
  const { code, stdout } = repo.run('--worktree');
  assert.equal(code, 1);
  assert.deepEqual(violationsOf(stdout), ['src/internal.ts:1:terse-comments']);
  assert.match(stdout, /^comments added: 1$/m);
});

test('.diff-lint.json attributionAllow admits attribution text in matching files only, never in a commit message', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', JSON.stringify({ attributionAllow: ['test/**'] }));
  const base = repo.commitAll('base');
  repo.write('test/rule.test.mjs', "const trailer = 'Claude-Session: https://claude.ai/x';\n");
  repo.write('src/main.mjs', "const trailer = 'Claude-Session: https://claude.ai/x';\n");
  assert.deepEqual(violationsOf(repo.run('--worktree').stdout), ['src/main.mjs:1:no-ai-attribution']);
  repo.write('src/main.mjs', 'const trailer = null;\n');
  const commit = repo.commitAll('add the rule test\n\nClaude-Session: https://claude.ai/x');
  assert.deepEqual(violationsOf(repo.run('--range', `${base}..HEAD`).stdout), [`${commit.slice(0, 7)}:COMMIT_MSG:3:no-ai-attribution`]);
});

test('an empty file the diff adds is caught in the worktree, staged and range modes', (t) => {
  const repo = makeRepo(t);
  const base = repo.commitAll('base');
  repo.write('Initialize', '');
  repo.write('pkg/__init__.py', '');
  assert.deepEqual(violationsOf(repo.run('--worktree').stdout), ['Initialize:1:no-empty-files']);
  repo.git('add', '-A');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['Initialize:1:no-empty-files']);
  const commit = repo.commitAll('add junk');
  assert.deepEqual(violationsOf(repo.run('--range', `${base}..HEAD`).stdout), [`${commit.slice(0, 7)}:Initialize:1:no-empty-files`]);
});

test('a byte-order mark at the start of an added file or of a commit message is caught', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('src/a.ts', '﻿export const a = 1;\n');
  repo.write('tools/run.ps1', '﻿Write-Output 1\n');
  repo.git('add', '-A');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['src/a.ts:1:no-stray-bytes']);
  const messagePath = join(repo.root, 'MSG.txt');
  writeFileSync(messagePath, '﻿feat: add a\n');
  assert.deepEqual(violationsOf(runCli(['--message-file', messagePath]).stdout), [`${messagePath}:1:no-stray-bytes`]);
});

test('a path that changes type to a symlink, to a gitlink and back is checked as one file', (t) => {
  const repo = makeRepo(t);
  repo.write('base.txt', 'hello\n');
  const base = repo.commitAll('base');
  const stageAs = (mode, object) => repo.git('update-index', '--cacheinfo', `${mode},${object},base.txt`);
  const commit = (message) => {
    const staged = repo.run('--staged');
    assert.equal(staged.code, 0, staged.stdout + staged.stderr);
    repo.git('commit', '-q', '-m', message);
  };
  repo.write('.git/link-target', 'target.txt');
  stageAs('120000', repo.git('hash-object', '-w', '.git/link-target').trim());
  commit('make base a symlink');
  stageAs('160000', base);
  commit('make base a gitlink');
  stageAs('100644', repo.git('rev-parse', `${base}:base.txt`).trim());
  commit('make base a file again');
  const range = repo.run('--range', `${base}..HEAD`);
  assert.equal(range.code, 0, range.stdout + range.stderr);
  assert.match(range.stdout, /^diff-lint: 0 violations, 3 changed files, 3 commits$/m);
});

test('files git diffs as binary because of -diff are counted as not read as text', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('.gitattributes', '* -diff\n');
  repo.write('a.js', 'x(); /** c */\nconst s = "Co-Authored-By: Claude <noreply@anthropic.com>";\n');
  repo.git('add', '-A');
  const { code, stdout } = repo.run('--staged');
  assert.equal(code, 0);
  assert.match(stdout, /^not checked for comments: binary \(not read as text\) \(2\)$/m);
  assert.deepEqual(JSON.parse(repo.run('--staged', '--json').stdout).notChecked, { 'binary (not read as text)': 2 });
});

test('a file with a NUL byte is counted as not read as text in every mode', (t) => {
  const repo = makeRepo(t);
  const base = repo.commitAll('base');
  repo.write('blob.js', 'x();\0/** c */\nconst s = "Co-Authored-By: Claude <noreply@anthropic.com>";\n');
  const notRead = /^not checked for comments: binary \(not read as text\) \(1\)$/m;
  assert.match(repo.run('--worktree').stdout, notRead, 'an untracked binary file');
  repo.git('add', '-A');
  assert.match(repo.run('--staged').stdout, notRead);
  repo.commitAll('add blob');
  assert.match(repo.run('--range', `${base}..HEAD`).stdout, notRead);
});

const allowEverything = JSON.stringify({ markdownAllow: ['**'], attributionAllow: ['**'] });

test('--staged reads .diff-lint.json from the index, not from an unstaged edit', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', '{}');
  repo.commitAll('base');
  repo.write('.diff-lint.json', allowEverything);
  repo.write('NOTES.md', '# notes\n');
  repo.write('credit.txt', 'Co-Authored-By: Claude <noreply@anthropic.com>\n');
  repo.git('add', 'NOTES.md', 'credit.txt');
  const unstaged = repo.run('--staged');
  assert.deepEqual(violationsOf(unstaged.stdout).sort(), ['NOTES.md:1:no-new-markdown', 'credit.txt:1:no-ai-attribution']);
  assert.doesNotMatch(unstaged.stdout, /^WARN/m);
});

test('--staged ignores a .diff-lint.json that was never committed or staged', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('.diff-lint.json', allowEverything);
  repo.write('NOTES.md', '# notes\n');
  repo.git('add', 'NOTES.md');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['NOTES.md:1:no-new-markdown']);
});

test('--staged looks the config up by its exact name, so a case variant is not the config', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('.Diff-Lint.json', allowEverything);
  repo.write('NOTES.md', '# notes\n');
  repo.git('add', '-A');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['NOTES.md:1:no-new-markdown']);
});

test('--range reads .diff-lint.json from each commit it checks, not from the working tree', (t) => {
  const repo = makeRepo(t);
  const base = repo.commitAll('base');
  repo.write('.diff-lint.json', JSON.stringify({ markdownAllow: ['docs/**'] }));
  repo.write('docs/a.md', '# a\n');
  repo.commitAll('allow docs');
  repo.git('rm', '-q', '.diff-lint.json');
  repo.write('docs/b.md', '# b\n');
  const withoutConfig = repo.commitAll('drop the config');
  repo.write('.diff-lint.json', allowEverything);
  assert.deepEqual(violationsOf(repo.run('--range', `${base}..HEAD`).stdout), [`${withoutConfig.slice(0, 7)}:docs/b.md:1:no-new-markdown`]);
});

test('a malformed .diff-lint.json exits 2', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', '{ not json');
  repo.commitAll('base');
  assert.equal(repo.run('--worktree').code, 2);
  repo.write('.diff-lint.json', JSON.stringify({ markdownAllow: 'docs/**' }));
  assert.equal(repo.run('--worktree').code, 2, 'markdownAllow must be an array of strings');
  repo.write('.diff-lint.json', JSON.stringify({ docCommentsAllow: [1] }));
  assert.equal(repo.run('--worktree').code, 2, 'docCommentsAllow must be an array of strings');
  repo.write('.diff-lint.json', JSON.stringify({ attributionAllow: 'test/**' }));
  assert.equal(repo.run('--worktree').code, 2, 'attributionAllow must be an array of strings');
});

test('--repo may point at a subdirectory and paths stay repo-relative', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('sub dir/a.py', '"""c"""\n');
  const { stdout } = runCli(['--worktree', '--repo', join(repo.root, 'sub dir')]);
  assert.deepEqual(violationsOf(stdout), ['sub dir/a.py:1:terse-comments']);
});

test('the current directory is the default repo', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('a.ts', '/** c */\n');
  assert.deepEqual(violationsOf(runCli(['--worktree'], { cwd: repo.root }).stdout), ['a.ts:1:terse-comments']);
});

test('git mv of an allowed markdown file to a path that is not allowed is a new markdown file', (t) => {
  const repo = makeRepo(t);
  repo.write('notes/CLAUDE.md', '# rules\n');
  const base = repo.commitAll('base');
  repo.git('mv', 'notes/CLAUDE.md', 'notes/lessons.md');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['notes/lessons.md:1:no-new-markdown']);
  const moved = repo.commitAll('move');
  assert.deepEqual(violationsOf(repo.run('--range', `${base}..HEAD`).stdout), [`${moved.slice(0, 7)}:notes/lessons.md:1:no-new-markdown`]);
});

test('a file moved out of attributionAllow is checked on every line, not only the added ones', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', JSON.stringify({ attributionAllow: ['test/**'] }));
  repo.write('test/quote.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nCo-Authored-By: Claude <noreply@anthropic.com>\nseven\n');
  const base = repo.commitAll('base');
  mkdirSync(join(repo.root, 'src'));
  repo.git('mv', 'test/quote.txt', 'src/release-notes.txt');
  repo.write('src/release-notes.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nCo-Authored-By: Claude <noreply@anthropic.com>\nseven\neight\n');
  repo.git('add', '-A');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['src/release-notes.txt:7:no-ai-attribution']);
  const moved = repo.commitAll('move');
  assert.deepEqual(violationsOf(repo.run('--range', `${base}..HEAD`).stdout), [`${moved.slice(0, 7)}:src/release-notes.txt:7:no-ai-attribution`]);
});

test('.diff-lint.json commentsAllow leaves the comments of matching files unchecked and says so', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', JSON.stringify({ commentsAllow: ['vendor/**'] }));
  repo.commitAll('base');
  const twoCommentLines = '// first line\n// second line\nexport const total = 1;\n';
  repo.write('vendor/theirs.ts', twoCommentLines);
  repo.write('src/ours.ts', twoCommentLines);
  const { code, stdout } = repo.run('--worktree');
  assert.equal(code, 1);
  assert.deepEqual(violationsOf(stdout), ['src/ours.ts:1:terse-comments', 'src/ours.ts:2:terse-comments']);
  assert.match(stdout, /^not checked for comments: .*listed in commentsAllow \(1\)/m);
});

test('a file moved out of commentsAllow has every comment checked, not only the added ones', (t) => {
  const repo = makeRepo(t);
  repo.write('.diff-lint.json', JSON.stringify({ commentsAllow: ['vendor/**'] }));
  repo.write('vendor/theirs.ts', '// first line\n// second line\nexport const total = 1;\nexport const more = 2;\nexport const most = 3;\n');
  repo.commitAll('base');
  mkdirSync(join(repo.root, 'src'));
  repo.git('mv', 'vendor/theirs.ts', 'src/ours.ts');
  assert.deepEqual(violationsOf(repo.run('--staged').stdout), ['src/ours.ts:1:terse-comments', 'src/ours.ts:2:terse-comments']);
});

test('only added lines of a modified markdown file are checked, and it is not new', (t) => {
  const repo = makeRepo(t);
  repo.write('notes.md', '# notes\n');
  repo.commitAll('base');
  repo.write('notes.md', '# notes\nmore\n');
  assert.equal(repo.run('--worktree').code, 0);
});

function logged(path) {
  return readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
}

test('each run appends one line of counts to the file named by DIFF_LINT_LOG', (t) => {
  const repo = makeRepo(t);
  repo.write('a.ts', 'export const a = 1;\n');
  repo.commitAll('base');
  const log = join(repo.root, '.git', 'lint.jsonl');
  repo.write('a.ts', 'export const a = 1; // why\n// one\n// two\nexport const b = 2; // eslint-disable-line\n');
  assert.equal(runCli(['--worktree', '--repo', repo.root], { env: { DIFF_LINT_LOG: log } }).code, 1);
  repo.write('a.ts', 'export const a = 1;\n');
  assert.equal(runCli(['--worktree', '--repo', repo.root], { env: { DIFF_LINT_LOG: log } }).code, 0);
  const [first, second] = logged(log);
  assert.equal(logged(log).length, 2);
  assert.match(first.time, /^\d{4}-\d\d-\d\dT/);
  assert.equal(first.repo, repo.root);
  assert.equal(first.mode, 'worktree');
  assert.deepEqual(first.violations, { 'terse-comments': 2 });
  assert.equal(first.changedFiles, 1);
  assert.equal(first.commentsAdded, 1);
  assert.equal(first.directivesAdded, 1);
  assert.deepEqual(second.violations, {});
});

test('a log that cannot be written does not change the verdict', (t) => {
  const repo = makeRepo(t);
  repo.write('a.ts', 'export const a = 1;\n');
  repo.commitAll('base');
  repo.write('blocker', 'a file where a folder is needed');
  const result = runCli(['--worktree', '--repo', repo.root], { env: { DIFF_LINT_LOG: join(repo.root, 'blocker', 'lint.jsonl') } });
  assert.equal(result.code, 0, result.stderr);
});

test('nothing is logged when DIFF_LINT_LOG is empty', (t) => {
  const repo = makeRepo(t);
  repo.write('a.ts', 'export const a = 1;\n');
  repo.commitAll('base');
  const result = runCli(['--worktree', '--repo', repo.root, '--json'], { env: { DIFF_LINT_LOG: '' } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).violations.length, 0);
});
