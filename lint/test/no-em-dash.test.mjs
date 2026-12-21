import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, runCli } from './helpers.mjs';

function violationsOf(stdout) {
  return stdout.split('\n').filter((line) => / no-em-dash: /.test(line));
}

function lintMessage(t, message) {
  const repo = makeRepo(t);
  const path = join(repo.root, 'COMMIT_EDITMSG');
  writeFileSync(path, message);
  return runCli(['--message-file', path]);
}

test('a commit message with an em dash fails on its line and is told what to write instead', (t) => {
  const { code, stdout } = lintMessage(t, 'fix: quoting\n\nFormatting only \u2014 no behavior change.\n');
  assert.equal(code, 1);
  const [violation, ...others] = violationsOf(stdout);
  assert.deepEqual(others, []);
  assert.match(violation, /COMMIT_EDITMSG:3: no-em-dash: .*a period, a semicolon or a comma/);
});

test('hyphens, a double hyphen and an en dash in a commit message pass', (t) => {
  const { code, stdout } = lintMessage(t, 'fix: re-run the 2\u20133 slow tests -- see the log\n');
  assert.deepEqual([code, violationsOf(stdout)], [0, []]);
});

test('an em dash in a file the commit adds is not this rule\'s to judge', (t) => {
  const repo = makeRepo(t);
  repo.commitAll('base');
  repo.write('notes.txt', 'a quoted source \u2014 kept as written\n');
  repo.git('add', '-A');
  const { code, stdout } = repo.run('--staged');
  assert.deepEqual([code, violationsOf(stdout)], [0, []]);
});

test('an em dash in the message of a commit in a range fails that commit', (t) => {
  const repo = makeRepo(t);
  const base = repo.commitAll('base');
  repo.commitAll('feat: add import \u2014 first cut');
  const { code, stdout } = repo.run('--range', `${base}..HEAD`);
  assert.equal(code, 1);
  assert.match(violationsOf(stdout)[0], /^[0-9a-f]{7}:COMMIT_MSG:1: no-em-dash: /);
});
