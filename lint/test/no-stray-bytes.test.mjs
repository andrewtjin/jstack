import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFileBytes, checkMessageBytes } from '../src/rules/no-stray-bytes.mjs';

const mark = '﻿';

function file(path, addedLines) {
  return { path, status: 'M', added: new Map(addedLines) };
}

function flaggedPaths(files, allow = []) {
  return checkFileBytes(files, allow).map((violation) => violation.path);
}

function messageFindings(message) {
  const lines = new Map(message.split('\n').map((text, index) => [index + 1, text]));
  return checkMessageBytes('COMMIT_MSG', lines).map((violation) => [violation.line, violation.message]);
}

test('a file whose added first line starts with a byte-order mark is flagged at line 1', () => {
  const [violation] = checkFileBytes([file('src/a.ts', [[1, `${mark}export const a = 1;`]])], []);
  assert.deepEqual([violation.path, violation.line, violation.rule], ['src/a.ts', 1, 'no-stray-bytes']);
  assert.match(violation.message, /without one/);
  assert.match(violation.message, /byteOrderMarkAllow/);
});

test('an old byte-order mark is not flagged when line 1 is not part of the diff', () => {
  assert.deepEqual(flaggedPaths([file('src/a.ts', [[5, 'x();']])]), []);
});

test('a file without the mark is not flagged', () => {
  assert.deepEqual(flaggedPaths([file('src/a.ts', [[1, 'export const a = 1;']])]), []);
});

test('PowerShell sources may keep the mark, and byteOrderMarkAllow adds more paths', () => {
  const marked = (path) => file(path, [[1, `${mark}x`]]);
  assert.deepEqual(flaggedPaths([marked('tools/run.ps1'), marked('a.psm1'), marked('m/a.psd1')]), []);
  assert.deepEqual(flaggedPaths([marked('data/export.csv'), marked('src/a.ts')], ['data/**']), ['src/a.ts']);
});

test('a commit message that starts with a byte-order mark is flagged with the way to write it instead', () => {
  const findings = messageFindings(`${mark}feat: add import\n\nbody`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0][0], 1);
  assert.match(findings[0][1], /-F/);
});

test('a control character in a commit message is flagged on its line and named', () => {
  const findings = messageFindings('fix: quoting\n\nbroken \u001b[0m here');
  assert.equal(findings.length, 1);
  assert.equal(findings[0][0], 3);
  assert.match(findings[0][1], /U\+001B/);
});

test('tabs and carriage returns in a commit message are fine', () => {
  assert.deepEqual(messageFindings('fix: quoting\r\n\r\n\tindented\r\n'), []);
});
