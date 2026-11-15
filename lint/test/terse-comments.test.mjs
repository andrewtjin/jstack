import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkComments } from '../src/rules/terse-comments.mjs';

function fileOf(path, content, addedLineNumbers) {
  const lines = content.split('\n');
  const numbers = addedLineNumbers ?? lines.map((_, index) => index + 1);
  return { path, added: new Map(numbers.map((n) => [n, lines[n - 1]])), read: () => content };
}

function lintOne(path, content, addedLineNumbers, options) {
  const result = checkComments([fileOf(path, content, addedLineNumbers)], options);
  return { ...result, lines: result.violations.map((violation) => violation.line), messages: result.violations.map((violation) => violation.message) };
}

const exactly = (length) => 'a'.repeat(length);

test('strings, templates, regexes and JSX text hold no comments', () => {
  for (const [path, content] of [
    ['a.ts', 'const url = "http://x";'],
    ['a.ts', 'const t = `a // b ${1} // c`;'],
    ['a.js', 'const r = /\\/\\//;'],
    ['a.tsx', 'const e = <p>a // b</p>;'],
    ['a.jsx', 'const e = <p>// b</p>;'],
    ['a.py', 'x = "#"\ny = f"{x}#"'],
    ['a.py', 'x = """s"""\ny = """multi\nline"""'],
  ]) {
    const result = lintOne(path, content);
    assert.deepEqual([result.lines, result.commentsAdded], [[], 0], `no comment expected in ${content}`);
  }
});

test('a terse line comment on its own line passes and is counted, in both languages', () => {
  for (const [path, content] of [['a.ts', 'x();\n\n// why: retry once\ny();'], ['a.py', 'x()\n\n# why: retry once\ny()']]) {
    const result = lintOne(path, content);
    assert.deepEqual([result.lines, result.commentsAdded], [[], 1], path);
  }
});

test('a line comment of exactly 100 characters passes and 101 fails, in both languages', () => {
  for (const marker of ['//', '#']) {
    const path = marker === '//' ? 'a.ts' : 'a.py';
    assert.deepEqual(lintOne(path, `${marker} ${exactly(100)}  `).lines, [], `${path}: 100 characters after trimming must pass`);
    const over = lintOne(path, `${marker} ${exactly(101)}`);
    assert.deepEqual(over.lines, [1], `${path}: 101 characters must fail`);
    assert.match(over.messages[0], /101 characters/);
    assert.match(over.messages[0], /100/);
    assert.match(over.messages[0], /names, types or a test/);
  }
});

test('a trailing comment is judged on length alone, in both languages', () => {
  assert.deepEqual(lintOne('a.ts', '// a\nx(); // b\n// c').lines, [], 'own-line comments are not adjacent through a line that holds code');
  assert.deepEqual(lintOne('a.ts', 'x(); // terse\ny(); // terse').lines, []);
  assert.deepEqual(lintOne('a.py', 'x = 1  # terse\ny = 2  # terse').lines, []);
  assert.deepEqual(lintOne('a.ts', `x(); // ${exactly(101)}`).lines, [1]);
  assert.deepEqual(lintOne('a.py', `x = 1  # ${exactly(101)}`).lines, [1]);
});

test('two adjacent added line comments both fail, in both languages', () => {
  for (const [path, content] of [['a.ts', 'x();\n// one\n// two\ny();'], ['a.py', 'x()\n# one\n# two\ny()']]) {
    const result = lintOne(path, content);
    assert.deepEqual(result.lines, [2, 3], path);
    assert.match(result.messages[0], /one line/);
    assert.match(result.messages[0], /names, types or a test/);
  }
});

test('an added line comment directly under an old comment fails, and the old one does not', () => {
  assert.deepEqual(lintOne('a.ts', '// old\n// added\nx();', [2]).lines, [2]);
  assert.deepEqual(lintOne('a.py', '# old\n# added\nx()', [2]).lines, [2]);
  assert.deepEqual(lintOne('a.ts', '// added\n/* old block */\nx();', [1]).lines, [1], 'a block comment line is a comment-only neighbour');
});

test('an unchanged old comment next to an added code line does not fail', () => {
  assert.deepEqual(lintOne('a.ts', '// old\n// old two\nconst added = 1;\nconst old = 2; // old trailing', [3]).lines, []);
  assert.deepEqual(lintOne('a.py', '# old\n# old two\nx = 1\n"""old doc"""', [3]).lines, []);
});

test('a multi-line block comment fails on each added line', () => {
  const content = 'const a = 1;\n/*\n one\n two\n*/\nconst b = 2;';
  const result = lintOne('a.cts', content);
  assert.deepEqual(result.lines, [2, 3, 4, 5]);
  assert.match(result.messages[0], /one line/);
  assert.deepEqual(lintOne('a.cts', content, [3, 6]).lines, [3], 'only added lines of the block are reported');
});

test('a single-line block comment passes within the limit and fails over it', () => {
  assert.deepEqual(lintOne('a.ts', 'f(/* terse */ a);').lines, []);
  assert.deepEqual(lintOne('a.ts', `/* ${exactly(100)} */\nx();`).lines, []);
  assert.deepEqual(lintOne('a.ts', `/* ${exactly(101)} */\nx();`).lines, [1]);
});

test('a JSX comment passes', () => {
  const result = lintOne('a.tsx', 'const e = <p>{/* c */}</p>;');
  assert.deepEqual([result.lines, result.commentsAdded], [[], 1]);
});

test('a one-line JSDoc fails outside docCommentsAllow and passes inside it at any length', () => {
  const content = '/** doc */\nexport const x = 1;';
  const outside = lintOne('src/a.ts', content);
  assert.deepEqual(outside.lines, [1]);
  assert.match(outside.messages[0], /docCommentsAllow/);
  assert.match(outside.messages[0], /\.diff-lint\.json/);
  assert.match(outside.messages[0], /types and names/);
  const inside = lintOne('src/a.ts', content, undefined, { docCommentsAllow: ['src/**'] });
  assert.deepEqual([inside.lines, inside.commentsAdded], [[], 1]);
  const longDoc = `/**\n * ${exactly(150)}\n * more\n */\nexport const y = 2;`;
  assert.deepEqual(lintOne('src/a.ts', longDoc, undefined, { docCommentsAllow: ['src/**'] }).lines, []);
  assert.deepEqual(lintOne('other/a.ts', content, undefined, { docCommentsAllow: ['src/**'] }).lines, [1], 'the glob must match the path');
});

test('a doc comment at the end of a file, or alone in it, is seen', () => {
  assert.deepEqual(lintOne('a.ts', 'x();\n/** trailing doc */\n').lines, [2]);
  assert.deepEqual(lintOne('a.ts', '/** only doc */').lines, [1]);
});

test('non-doc comments in a docCommentsAllow file still follow the line rules', () => {
  const result = lintOne('src/a.ts', '/** doc */\nx();\n// one\n// two', undefined, { docCommentsAllow: ['src/**'] });
  assert.deepEqual(result.lines, [3, 4]);
});

test('a Python docstring fails outside docCommentsAllow and passes inside it', () => {
  const content = 'def f():\n    """Doc\n    more.\n    """\n    return 1';
  const outside = lintOne('pkg/a.py', content);
  assert.deepEqual(outside.lines, [2, 3, 4]);
  assert.match(outside.messages[0], /docCommentsAllow/);
  assert.deepEqual(lintOne('pkg/a.py', '"""Module doc."""\nclass C:\n    """C doc."""').lines, [1, 3]);
  const inside = lintOne('pkg/a.py', content, undefined, { docCommentsAllow: ['pkg/*.py'] });
  assert.deepEqual([inside.lines, inside.commentsAdded], [[], 1]);
  const besideDocstring = lintOne('pkg/a.py', 'def f():\n    """Doc."""\n    # step\n    return 1', undefined, { docCommentsAllow: ['pkg/*.py'] });
  assert.deepEqual(besideDocstring.lines, [3], 'a docstring line is a comment-only neighbour');
});

test('a license header passes at any length, also after a shebang, in both languages', () => {
  const jsHeader = `/*\n * Copyright 2026 Example Ltd.\n * ${exactly(150)}\n */\nexport const x = 1;`;
  assert.deepEqual(lintOne('a.ts', jsHeader).lines, []);
  assert.deepEqual(lintOne('a.ts', '// SPDX-License-Identifier: MIT\n// Copyright 2026 Example\nx();').lines, [], 'a run of header line comments is one header');
  assert.deepEqual(lintOne('a.mjs', '#!/usr/bin/env node\n/* license: MIT\n more */\nx();').lines, []);
  assert.deepEqual(lintOne('a.py', `# Copyright 2026 Example\n# ${exactly(150)}\nx = 1`).lines, []);
  assert.deepEqual(lintOne('a.py', '#!/usr/bin/env python\n# SPDX-License-Identifier: MIT\n# second header line\nx = 1').lines, []);
  assert.equal(lintOne('a.ts', '// Copyright 2026 Example\nx();').commentsAdded, 1, 'a license header is an allowed comment');
  assert.deepEqual(lintOne('a.mjs', `#!/usr/bin/env node\nx(); /* Copyright 2026 Example. ${exactly(150)} */`).lines, [], 'after a shebang the header begins on line 2 even beside code');
  assert.deepEqual(lintOne('a.mjs', `x();\ny(); /* Copyright 2026 Example. ${exactly(150)} */`).lines, [2], 'without a shebang line 2 is not the header');
});

test('license words below the header do not exempt a comment', () => {
  assert.deepEqual(lintOne('a.ts', 'x();\n/* license\n note */').lines, [2, 3]);
  assert.deepEqual(lintOne('a.ts', `x();\n// copyright ${exactly(120)}`).lines, [2]);
  assert.deepEqual(lintOne('a.py', `x = 1\n# license ${exactly(120)}`).lines, [2]);
});

test('JS directives are counted, not flagged, and are not counted as comments', () => {
  const directives = [
    '#!/usr/bin/env node',
    '// eslint-disable-next-line no-console',
    '/* eslint-disable */',
    '/* eslint-enable */',
    '// @ts-expect-error',
    '// @ts-ignore',
    '// @ts-check',
    '// @ts-nocheck',
    '// prettier-ignore',
    '// biome-ignore lint: x',
    '/* istanbul ignore next */',
    '/* c8 ignore next */',
    '/* v8 ignore next */',
    'const v = /*#__PURE__*/ f();',
    'import(/* @vite-ignore */ p);',
    'import(/* webpackChunkName: "x" */ "./x");',
    '/// <reference types="node" />',
  ];
  const result = lintOne('a.ts', directives.join('\n'));
  assert.deepEqual(result.violations, [], 'directives must not be violations, even when adjacent');
  assert.equal(result.directives, directives.length);
  assert.equal(result.commentsAdded, 0);
});

test('Python directives are counted, not flagged, and are not counted as comments', () => {
  const directives = [
    '#!/usr/bin/env python',
    '# -*- coding: utf-8 -*-',
    'import os  # noqa: F401',
    'x = 1  # type: ignore[assignment]',
    'if x:  # pragma: no cover',
    '    pass',
    '# fmt: off',
    '# fmt: on',
    'y = 2  # fmt: skip',
    '# pylint: disable=invalid-name',
    '# ruff: noqa: E501',
    '# mypy: ignore-errors',
    '# pyright: basic',
  ];
  const result = lintOne('a.py', directives.join('\n'));
  assert.deepEqual(result.violations, []);
  assert.equal(result.directives, directives.length - 1);
  assert.equal(result.commentsAdded, 0);
});

test('a prose comment that merely mentions a directive word is a comment', () => {
  const result = lintOne('a.ts', 'x(); // we used eslint-disable here before');
  assert.deepEqual([result.directives, result.commentsAdded], [0, 1]);
});

test('comments added counts each allowed comment once and excludes failures and directives', () => {
  const content = '// terse one\nx(); // trailing\nf(/* inline */ a);\n\n/** doc fails */\n// @ts-ignore\ny();';
  const result = lintOne('a.ts', content);
  assert.deepEqual([result.lines, result.commentsAdded, result.directives], [[5], 3, 1]);
  assert.equal(lintOne('a.ts', '// old\nx(); // added', [2]).commentsAdded, 1, 'old comments are not counted');
});

test('every listed extension is checked', () => {
  for (const extension of ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts']) {
    assert.deepEqual(lintOne(`a${extension}`, '/** doc */\nx();').lines, [1], `${extension} must be checked`);
  }
});

test('unsupported extensions are reported as not checked', () => {
  const result = checkComments([fileOf('src/main.rs', '// c'), fileOf('b.rs', 'x'), fileOf('Makefile', '# c')]);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(Object.fromEntries(result.notChecked), { '.rs': 2, '(no extension)': 1 });
});

test('violations carry the rule id and the repo-relative path', () => {
  const [violation] = checkComments([fileOf('dir with space/a.ts', '/** c */\nx();')]).violations;
  assert.deepEqual([violation.rule, violation.path, violation.line], ['terse-comments', 'dir with space/a.ts', 1]);
});

test('Python files are reported as not checked when Python is unavailable', () => {
  const result = checkComments([fileOf('a.py', '"""c"""')], { python: 'python-command-that-does-not-exist' });
  assert.deepEqual(result.violations, [], 'no verdict is possible without Python');
  assert.deepEqual(Object.fromEntries(result.notChecked), { '.py (python unavailable)': 1 });
});

test('a Python file that does not tokenize is reported as not checked', () => {
  const result = checkComments([fileOf('a.py', 'x = """unterminated\n# c')]);
  assert.deepEqual(Object.fromEntries(result.notChecked), { '.py (parse error)': 1 });
});

test('a terse comment directly above a tool directive passes, because the reason for a suppression belongs next to it', () => {
  for (const [path, content] of [
    ['a.ts', 'x();\n// the rule misreads generated ids here\n// eslint-disable-next-line no-console\ny();'],
    ['a.py', 'x()\n# the stub lacks this attribute\n# type: ignore\ny()'],
  ]) {
    const result = lintOne(path, content);
    assert.deepEqual([result.lines, result.commentsAdded, result.directives], [[], 1, 1], path);
  }
});

test('two prose comments still fail as adjacent when a directive follows them', () => {
  const result = lintOne('a.ts', 'x();\n// first\n// second\n// eslint-disable-next-line no-console\ny();');
  assert.deepEqual(result.lines, [2, 3]);
});
