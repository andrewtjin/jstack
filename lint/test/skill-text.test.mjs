import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hookPath = fileURLToPath(new URL('../bin/skill-text-hook.mjs', import.meta.url));

const allowed = { code: 0, stderr: '' };

const frontmatter = '---\nname: sample\ndescription: A sample skill.\n---\n';

function hookOnInput(input) {
  const run = spawnSync(process.execPath, [hookPath], { input, encoding: 'utf8' });
  return { code: run.status, stderr: run.stderr };
}

function withSkill(existingText, run) {
  const folder = mkdtempSync(join(tmpdir(), 'skill-text-'));
  try {
    mkdirSync(join(folder, 'sample'));
    const path = join(folder, 'sample', 'SKILL.md');
    if (existingText !== null) writeFileSync(path, existingText);
    return run((tool_name, tool_input) => hookOnInput(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input: { file_path: path, ...tool_input }, cwd: folder })), folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function edit(existingText, old_string, new_string, extra = {}) {
  return withSkill(existingText, (hook) => hook('Edit', { old_string, new_string, ...extra }));
}

function write(existingText, content) {
  return withSkill(existingText, (hook) => hook('Write', { content }));
}

function words(count) {
  return Array.from({ length: count }, () => 'word').join(' ');
}

test('an edit that adds a date to the body is blocked, and the message names the date and the fix', () => {
  const { code, stderr } = edit(`${frontmatter}Mark the cue.\n`, 'Mark the cue.', 'Mark the cue (Andrew, 11/8/26: "the for two rule stands").');
  assert.equal(code, 2);
  assert.match(stderr, /^skill-text: Edit blocked\./);
  assert.match(stderr, /11\/8\/26/);
  assert.match(stderr, /references\//);
});

test('a date with no year and a date written year first are both caught', () => {
  assert.match(edit(`${frontmatter}Rule.\n`, 'Rule.', 'Rule, since 9/24.').stderr, /9\/24/);
  assert.match(edit(`${frontmatter}Rule.\n`, 'Rule.', 'Rule, since 2026-09-24.').stderr, /2026-09-24/);
});

test('an edit near a date the file already has is allowed', () => {
  assert.deepEqual(edit(`${frontmatter}Old rule (9/24). Keep it.\n`, 'Keep it.', 'Keep it short.'), allowed);
});

test('moving an existing date within the file is allowed, and adding a second copy is not', () => {
  const text = `${frontmatter}First (9/24).\nSecond.\n`;
  assert.deepEqual(write(text, `${frontmatter}First.\nSecond (9/24).\n`), allowed);
  assert.equal(write(text, `${frontmatter}First (9/24).\nSecond (9/24).\n`).code, 2);
});

test('a date in a code span, a fenced block or the frontmatter is allowed', () => {
  assert.deepEqual(edit(`${frontmatter}Name it.\n`, 'Name it.', 'Name it `[11.8] Bill---Transcript.html` or `11/8`.'), allowed);
  assert.deepEqual(edit(`${frontmatter}Example.\n`, 'Example.', 'Example.\n```\nrecorded 11/8/26\n```'), allowed);
  assert.deepEqual(edit(`${frontmatter}Body.\n`, 'description: A sample skill.', 'description: A sample skill.\nmetadata:\n  updated: 2026-11-29'), allowed);
});

test('a ratio that cannot be a date is allowed', () => {
  assert.deepEqual(edit(`${frontmatter}Run it.\n`, 'Run it.', 'Run it 24/7 on a 50/50 split.'), allowed);
});

test('a new skill file with a date in its body is blocked', () => {
  assert.equal(write(null, `${frontmatter}Do this since 11/8.\n`).code, 2);
  assert.deepEqual(write(null, `${frontmatter}Do this.\n`), allowed);
});

test('an edit that adds a model version is blocked wherever it sits, and told to name the tier', () => {
  const { code, stderr } = edit(`${frontmatter}Draft on the workhorse.\n`, 'the workhorse', '`claude-opus-5-5`');
  assert.equal(code, 2);
  assert.match(stderr, /adds a model version: claude-opus-5-5\. .*names the tier/);
  assert.equal(edit(`${frontmatter}Run it.\n`, 'Run it.', "Run it.\n```\nagent(p, { model: 'claude-sonnet-5-5' })\n```").code, 2);
  assert.equal(write(null, '---\nname: sample\ndescription: A sample skill.\nmodel: claude-haiku-5-5\n---\nBody.\n').code, 2);
});

test('a tier name, and a version the file already has, are allowed', () => {
  assert.deepEqual(edit(`${frontmatter}Draft on the workhorse.\n`, 'the workhorse', '`opus`, never on fable'), allowed);
  assert.deepEqual(edit(`${frontmatter}Draft on \`claude-opus-5-5\`. Keep it.\n`, 'Keep it.', 'Keep it short.'), allowed);
  assert.deepEqual(edit(`${frontmatter}Use claude-opus-5-5 for the judge.\n`, 'Use claude-opus-5-5 for the judge.', 'The judge runs on claude-opus-5-5.'), allowed);
});

test('an edit that grows a file past the word limit is blocked, with both counts in the message', () => {
  const { code, stderr } = edit(`${frontmatter}${words(4990)} end.\n`, 'end.', `end ${words(20)}.`);
  assert.equal(code, 2);
  assert.match(stderr, /5,0\d\d words/);
  assert.match(stderr, /limit is 5,000/);
});

test('a file already past the word limit can be cut or edited in place, and cannot grow', () => {
  const text = `${frontmatter}${words(6000)} one two three.\n`;
  assert.deepEqual(edit(text, 'one two three.', 'one.'), allowed);
  assert.deepEqual(edit(text, 'one two three.', 'four five six.'), allowed);
  assert.equal(edit(text, 'one two three.', 'one two three four.').code, 2);
});

test('a file under the word limit can grow', () => {
  assert.deepEqual(edit(`${frontmatter}${words(100)} end.\n`, 'end.', `end ${words(200)}.`), allowed);
});

test('replace_all is checked on the whole result', () => {
  const text = `${frontmatter}Mark it. Then mark it.\n`;
  assert.equal(edit(text, 'it', 'it (11/8)', { replace_all: true }).code, 2);
  assert.deepEqual(edit(text, 'it', 'the cue', { replace_all: true }), allowed);
});

test('a file that is not SKILL.md is not checked', () => {
  withSkill(null, (hook, folder) => {
    const run = hookOnInput(JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(folder, 'notes.md'), content: 'Since 11/8/26.' }, cwd: folder }));
    assert.deepEqual(run, allowed);
  });
});

test('an edit whose old text is not in the file is left for the Edit tool to refuse', () => {
  assert.deepEqual(edit(`${frontmatter}Body.\n`, 'not there', 'since 11/8'), allowed);
});

test('another tool is not checked', () => {
  assert.deepEqual(withSkill(`${frontmatter}Body.\n`, (hook) => hook('Read', {})), allowed);
});

test('input the hook cannot read blocks the call and says the fault is in the tooling', () => {
  const { code, stderr } = hookOnInput('not json');
  assert.equal(code, 2);
  assert.match(stderr, /tooling fault/);
});
