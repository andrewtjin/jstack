import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkMarkdown, globToRegExp } from '../src/rules/no-new-markdown.mjs';

function flaggedPaths(files, extraAllow = []) {
  return checkMarkdown(files, extraAllow).map((violation) => violation.path);
}

const added = (path) => ({ path, status: 'A' });

test('globs support * within a segment and ** across segments', () => {
  assert.equal(globToRegExp('docs/*.md').test('docs/a.md'), true);
  assert.equal(globToRegExp('docs/*.md').test('docs/sub/a.md'), false, '* must not cross /');
  assert.equal(globToRegExp('docs/**').test('docs/sub/deep/a.md'), true);
  assert.equal(globToRegExp('**/NOTES.md').test('NOTES.md'), true, '**/ must match zero directories');
  assert.equal(globToRegExp('**/NOTES.md').test('a/b/NOTES.md'), true);
  assert.equal(globToRegExp('a.md').test('a_md'), false, 'dots must be literal');
});

test('a new markdown file outside the allowlist fails', () => {
  assert.deepEqual(flaggedPaths([added('notes.md'), added('docs/guide.mdx'), added('x/y.markdown')]), ['notes.md', 'docs/guide.mdx', 'x/y.markdown']);
});

test('the default allowlist admits root docs and agent instruction files anywhere', () => {
  const allowed = ['README.md', 'CHANGELOG.md', 'LICENSE.md', 'CLAUDE.md', 'pkg/CLAUDE.md', 'AGENTS.md', 'a/b/AGENTS.md', 'SKILL.md', 'skills/x/SKILL.md'];
  assert.deepEqual(flaggedPaths(allowed.map(added)), []);
});

test('README.md, CHANGELOG.md and LICENSE.md are allowed only at the root', () => {
  assert.deepEqual(flaggedPaths([added('pkg/README.md'), added('pkg/CHANGELOG.md'), added('pkg/LICENSE.md')]), ['pkg/README.md', 'pkg/CHANGELOG.md', 'pkg/LICENSE.md']);
});

test('editing or deleting an existing markdown file is fine', () => {
  assert.deepEqual(flaggedPaths([{ path: 'notes.md', status: 'M' }, { path: 'old.md', status: 'D' }]), []);
});

test('copying to a markdown file, or renaming a non-markdown file to one, creates markdown', () => {
  const files = [
    { path: 'copy.md', oldPath: 'orig.md', status: 'C' },
    { path: 'notes.md', oldPath: 'notes.txt', status: 'R' },
    { path: 'moved/old.md', oldPath: 'old.md', status: 'R' },
  ];
  assert.deepEqual(flaggedPaths(files), ['copy.md', 'notes.md']);
});

test('renaming an allowed markdown file to a path that is not allowed creates markdown', () => {
  const files = [
    { path: 'notes/lessons.md', oldPath: 'notes/CLAUDE.md', status: 'R' },
    { path: 'other/plan.md', oldPath: 'docs/plan.md', status: 'R' },
    { path: 'docs/kept.md', oldPath: 'CLAUDE.md', status: 'R' },
  ];
  assert.deepEqual(flaggedPaths(files, ['docs/**']), ['notes/lessons.md', 'other/plan.md']);
});

test('repo globs extend the allowlist', () => {
  assert.deepEqual(flaggedPaths([added('docs/a/b.md'), added('other.md')], ['docs/**']), ['other.md']);
});

test('the violation points at line 1 and says what to do instead', () => {
  const [violation] = checkMarkdown([added('notes.md')], []);
  assert.equal(violation.line, 1);
  assert.equal(violation.rule, 'no-new-markdown');
  assert.match(violation.message, /markdownAllow/);
  assert.match(violation.message, /instead/);
});

test('markdown inside a project skill folder is allowed, since skills and their feature maps are markdown by design', () => {
  assert.deepEqual(flaggedPaths([added('.claude/skills/verify-app/features/start-game.md'), added('packages/x/.claude/skills/y/notes.md')]), []);
});
