import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEmptyFiles } from '../src/rules/no-empty-files.mjs';

function file(path, content = '', status = 'A') {
  const added = new Map(content === '' ? [] : content.split('\n').map((text, index) => [index + 1, text]));
  return { path, status, added, read: () => content };
}

function flaggedPaths(files, allow = []) {
  return checkEmptyFiles(files, allow).map((violation) => violation.path);
}

test('an added empty file is flagged, whatever it is called', () => {
  assert.deepEqual(flaggedPaths([file('Initialize'), file('src/store)'), file('120s'), file('docs/notes.txt')]), ['Initialize', 'src/store)', '120s', 'docs/notes.txt']);
});

test('the violation points at line 1 and says what to do', () => {
  const [violation] = checkEmptyFiles([file('Run')], []);
  assert.deepEqual([violation.line, violation.rule], [1, 'no-empty-files']);
  assert.match(violation.message, /delete it/);
  assert.match(violation.message, /emptyFilesAllow/);
});

test('conventional empty placeholders are allowed in any folder', () => {
  assert.deepEqual(flaggedPaths([file('pkg/__init__.py'), file('__init__.py'), file('logs/.gitkeep'), file('a/.keep'), file('pkg/py.typed'), file('.nojekyll')]), []);
});

test('an added file with content is not flagged', () => {
  assert.deepEqual(flaggedPaths([file('a.txt', 'x')]), []);
});

test('an added binary file has no added lines but is not empty', () => {
  const binary = { path: 'logo.png', status: 'A', added: new Map(), read: () => '\u0089PNG' };
  assert.deepEqual(flaggedPaths([binary]), []);
});

test('only files the diff creates are checked', () => {
  assert.deepEqual(flaggedPaths([file('old.txt', '', 'M'), file('gone.txt', '', 'D')]), []);
});

test('emptyFilesAllow globs exempt matching paths only', () => {
  assert.deepEqual(flaggedPaths([file('test/fixtures/empty.txt'), file('src/empty.txt')], ['test/fixtures/**']), ['src/empty.txt']);
});
