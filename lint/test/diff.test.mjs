import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff } from '../src/diff.mjs';

const nameStatus = ['M', 'src/a b.ts', 'A', 'new.md', 'R087', 'old.py', 'new dir/new.py', 'D', 'gone.js', ''].join('\0');

const patch = [
  'diff --git a/src/a b.ts b/src/a b.ts',
  'index 1..2 100644',
  '--- a/src/a b.ts',
  '+++ b/src/a b.ts',
  '@@ -1,0 +2,2 @@',
  '+const a = 1;',
  '++plus-leading',
  '@@ -9 +11 @@',
  '-old',
  '+new // c',
  '\\ No newline at end of file',
  'diff --git a/new.md b/new.md',
  'new file mode 100644',
  'index 0000000..e69de29',
  'diff --git a/old.py b/new dir/new.py',
  'similarity index 87%',
  'rename from old.py',
  'rename to new dir/new.py',
  '@@ -3 +3 @@',
  '-x = 1',
  '+x = 2',
  'diff --git a/gone.js b/gone.js',
  'deleted file mode 100644',
  '@@ -1 +0,0 @@',
  '-gone',
  '',
].join('\n');

test('parseDiff pairs name-status entries with their hunks', () => {
  const files = parseDiff(nameStatus, patch);
  assert.deepEqual(files.map((file) => [file.status, file.path, file.oldPath]), [
    ['M', 'src/a b.ts', undefined],
    ['A', 'new.md', undefined],
    ['R', 'new dir/new.py', 'old.py'],
    ['D', 'gone.js', undefined],
  ]);
});

test('parseDiff records added line numbers in the new file and their text', () => {
  const [modified, emptyNew, renamed, deleted] = parseDiff(nameStatus, patch);
  assert.deepEqual([...modified.added], [[2, 'const a = 1;'], [3, '+plus-leading'], [11, 'new // c']]);
  assert.deepEqual([...emptyNew.added], []);
  assert.deepEqual([...renamed.added], [[3, 'x = 2']]);
  assert.deepEqual([...deleted.added], []);
});

test('parseDiff reads a typechange, which git prints as a deletion then an addition, as one file', () => {
  const typechange = [
    'diff --git a/base.txt b/base.txt',
    'deleted file mode 100644',
    'index ce01362..0000000',
    '--- a/base.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-hello',
    'diff --git a/base.txt b/base.txt',
    'new file mode 120000',
    'index 0000000..4cbb553',
    '--- /dev/null',
    '+++ b/base.txt',
    '@@ -0,0 +1 @@',
    '+target.txt',
    '\\ No newline at end of file',
    'diff --git a/after.ts b/after.ts',
    'index 1..2 100644',
    '--- a/after.ts',
    '+++ b/after.ts',
    '@@ -1,0 +2 @@',
    '+const b = 2;',
    '',
  ].join('\n');
  const files = parseDiff(['T', 'base.txt', 'M', 'after.ts', ''].join('\0'), typechange);
  assert.deepEqual(files.map((file) => [file.status, file.path, [...file.added]]), [
    ['T', 'base.txt', [[1, 'target.txt']]],
    ['M', 'after.ts', [[2, 'const b = 2;']]],
  ]);
});

test('parseDiff refuses mismatched input instead of guessing', () => {
  assert.throws(() => parseDiff(nameStatus, ''), /mismatch/);
});
