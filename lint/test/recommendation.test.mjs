import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const hookPath = fileURLToPath(new URL('../bin/recommendation-hook.mjs', import.meta.url));

const allowed = { code: 0, stderr: '', stdout: '' };

function hookOnInput(input) {
  const run = spawnSync(process.execPath, [hookPath], { input, encoding: 'utf8' });
  return { code: run.status, stderr: run.stderr, stdout: run.stdout };
}

function hook(tool_name, tool_input) {
  return hookOnInput(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: process.cwd() }));
}

function question(text, ...labels) {
  return { question: text, header: 'Pick', multiSelect: false, options: labels.map((label) => ({ label, description: 'Why this fits the project.' })) };
}

function ask(...questions) {
  return hook('AskUserQuestion', { questions });
}

test('a question whose options include a recommended one passes', () => {
  assert.deepEqual(ask(question('Which store?', 'SQLite (Recommended)', 'Postgres')), allowed);
  assert.deepEqual(ask(question('Which store?', 'Postgres', 'SQLite (Recommended) ')), allowed);
  assert.deepEqual(ask(question('Which store?', 'SQLite (Recommended)', 'Postgres'), question('Ship now?', 'Wait (Recommended)', 'Ship')), allowed);
});

test('a question with no recommended option is blocked, named, and told how to mark one', () => {
  const { code, stderr, stdout } = ask(question('Which store?', 'SQLite (Recommended)', 'Postgres'), question('Ship now?', 'Wait', 'Ship'));
  assert.deepEqual([code, stdout], [2, '']);
  assert.match(stderr, /^recommendation: AskUserQuestion blocked\./);
  assert.match(stderr, /"Ship now\?" has none; put your pick first, end its label with \(Recommended\)/);
  assert.doesNotMatch(stderr, /Which store/);
});

test('a recommendation made anywhere but the end of a label does not count', () => {
  assert.equal(ask(question('Which store?', 'SQLite', 'Postgres')).code, 2);
  assert.equal(ask(question('Which store?', '(Recommended) SQLite', 'Postgres')).code, 2);
  assert.equal(ask({ question: 'Which store?', options: [{ label: 'SQLite', description: 'This one is (Recommended)' }, { label: 'Postgres', description: 'x' }] }).code, 2);
});

test('a question without a readable list of options is blocked rather than waved through', () => {
  for (const questions of [[{ question: 'Which store?' }], [{ question: 'Which store?', options: 'SQLite' }], [null]]) assert.equal(hook('AskUserQuestion', { questions }).code, 2);
});

test('another tool, and a call with no questions, pass untouched', () => {
  assert.deepEqual(hook('Bash', { command: 'echo which one?' }), allowed);
  assert.deepEqual(hook('mcp__forms__ask', { questions: [question('Which store?', 'SQLite', 'Postgres')] }), allowed);
  assert.deepEqual(hook('AskUserQuestion', {}), allowed);
  assert.deepEqual(hook('AskUserQuestion', undefined), allowed);
});

test('input the hook cannot read blocks as a tooling fault', () => {
  const { code, stderr } = hookOnInput('not json');
  assert.equal(code, 2);
  assert.match(stderr, /^recommendation: call blocked because the check itself failed[^]*tooling fault/);
});
