import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hookPath = fileURLToPath(new URL('../bin/agent-model-hook.mjs', import.meta.url));

function hookOnInput(input) {
  const run = spawnSync(process.execPath, [hookPath], { input, encoding: 'utf8' });
  return { code: run.status, stderr: run.stderr };
}

function hook(tool_name, tool_input, cwd = process.cwd()) {
  return hookOnInput(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }));
}

const allowed = { code: 0, stderr: '' };

function workflow(script) {
  return hook('Workflow', { script });
}

function scriptFolder(t, files) {
  const folder = mkdtempSync(join(tmpdir(), 'agent model '));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}

const modelled = `export const meta = { name: 'review', description: 'x', phases: [{ title: 'Find', model: 'sonnet' }] }
const found = await pipeline(
  ['a', 'b'],
  (item) => agent(\`look at \${item}; an agent() without a model is the fault\`, { label: item, phase: 'Find', model: 'sonnet', schema: { type: 'object' } }),
  (result) => parallel([() => agent('verify', { "model": "opus" })]),
)
return { found, agent: found.agent }
`;

test('an Agent call that names its model passes', () => {
  assert.deepEqual(hook('Agent', { description: 'd', prompt: 'p', model: 'haiku' }), allowed);
  assert.deepEqual(hook('Task', { description: 'd', prompt: 'p', model: 'sonnet' }), allowed);
});

test('an Agent call without a model is blocked and told what to add', () => {
  for (const input of [{ description: 'd', prompt: 'p' }, { prompt: 'p', model: '' }, { prompt: 'p', model: ' ' }, { prompt: 'p', model: null }]) {
    const { code, stderr } = hook('Agent', input);
    assert.equal(code, 2);
    assert.match(stderr, /Agent blocked/);
    assert.match(stderr, /sets no model/);
    assert.match(stderr, /'haiku', 'sonnet' or 'opus'/);
  }
  assert.equal(hook('Task', { prompt: 'p' }).code, 2);
});

test('a fork is blocked even with a model, because it ignores it', () => {
  const { code, stderr } = hook('Agent', { prompt: 'p', subagent_type: 'fork', model: 'haiku' });
  assert.equal(code, 2);
  assert.match(stderr, /fork always runs on the caller's model/);
});

test('other tools pass untouched', () => {
  assert.deepEqual(hook('Bash', { command: 'agent("x")' }), allowed);
  assert.deepEqual(hook('constructor', {}), allowed);
  assert.deepEqual(hook('SendMessage', { to: 'a', message: 'm' }), allowed);
});

test('a workflow whose every agent() names a literal model passes', () => {
  assert.deepEqual(workflow(modelled), allowed);
  assert.deepEqual(workflow("log('nothing to start')\nreturn 1"), allowed);
});

test('an agent() without options or without a model is blocked with its line', () => {
  const bare = workflow("const a = 1\nconst r = await agent('find bugs')\n");
  assert.equal(bare.code, 2);
  assert.match(bare.stderr, /Workflow blocked/);
  assert.match(bare.stderr, /line 2: agent\(\) has no options/);
  const unmodelled = workflow("await agent('find bugs', { label: 'x', schema: {} })");
  assert.equal(unmodelled.code, 2);
  assert.match(unmodelled.stderr, /line 1: agent\(\) sets no model/);
});

test('every unmodelled agent() is listed, not only the first', () => {
  const { stderr } = workflow("await agent('a')\nawait agent('b', { model: 'opus' })\nawait agent('c', { label: 'c' })\n");
  assert.match(stderr, /line 1: /);
  assert.doesNotMatch(stderr, /line 2: /);
  assert.match(stderr, /line 3: /);
});

test('a model that is not a string literal is blocked', () => {
  for (const options of ['{ model: tier }', '{ model }', '{ model: item.model }', '{ model: `${tier}` }', "{ model: '' }", '{ model: undefined }', "{ model: fast ? 'haiku' : tier }", "{ ['model']: 'opus' }"]) {
    const { code, stderr } = workflow(`await agent('p', ${options})`);
    assert.equal(code, 2, options);
    assert.match(stderr, /line 1: /, options);
  }
});

test('a choice between literal models passes', () => {
  assert.deepEqual(workflow("await agent('p', { model: hard ? 'opus' : ('sonnet') })"), allowed);
  assert.deepEqual(workflow("await agent('p', { model: `haiku` })"), allowed);
});

test('a const set to a literal model counts as fixed', () => {
  assert.deepEqual(workflow("const OPUS = 'claude-opus-5-5'\nexport const FAST = 'haiku'\nawait agent('p', { model: OPUS })\nawait agent('q', { model: hard ? OPUS : FAST })"), allowed);
});

test('a name that is not one const set to a literal is blocked', () => {
  const scripts = [
    "let TIER = 'opus'\nawait agent('p', { model: TIER })",
    "const TIER = args.model\nawait agent('p', { model: TIER })",
    "const OPUS = 'opus'\nconst TIER = OPUS\nawait agent('p', { model: TIER })",
    "const TIER = 'opus'\nconst run = (TIER) => agent('p', { model: TIER })\nawait run(undefined)",
    "const TIER = 'opus'\nfor (const { TIER } of rows) await agent('p', { model: TIER })",
    "const TIER = ''\nawait agent('p', { model: TIER })",
  ];
  for (const script of scripts) {
    const { code, stderr } = workflow(script);
    assert.equal(code, 2, script);
    assert.match(stderr, /neither a string literal nor a const set to one/, script);
  }
});

test('options that are not written out in the call are blocked', () => {
  for (const call of ["agent('p', options)", "agent('p', ...rest)", "agent(...all)", "agent('p', withModel({ label: 'x' }))"]) {
    assert.equal(workflow(`await ${call}`).code, 2, call);
  }
});

test('a spread can come before the model but not after it', () => {
  assert.deepEqual(workflow("await agent('p', { ...options, model: 'sonnet' })"), allowed);
  const { code, stderr } = workflow("await agent('p', { model: 'sonnet', ...options })");
  assert.equal(code, 2);
  assert.match(stderr, /put model last/);
});

test('agent handed on as a value is blocked; a property called agent is not', () => {
  for (const script of ['await parallel(items.map(agent))', 'const run = agent\nawait run("p")', 'await agent.call(null, "p")', 'const tools = { agent }']) {
    const { code, stderr } = workflow(script);
    assert.equal(code, 2, script);
    assert.match(stderr, /call agent\(\) directly/, script);
  }
  assert.deepEqual(workflow("const row = { agent: 'x' }\nlog(row.agent)\nconst { agent: who } = row\n// agent('p')\nlog('agent(p)')"), allowed);
});

test('a child workflow is blocked, since its script is not read', () => {
  const { code, stderr } = workflow("await workflow('saved-review', { target: 'x' })");
  assert.equal(code, 2);
  assert.match(stderr, /line 1: workflow\(\) starts agents/);
});

test('a script file is read and judged like an inline script', (t) => {
  const folder = scriptFolder(t, { 'good.js': modelled, 'bad.js': "await agent('p')\n" });
  assert.deepEqual(hook('Workflow', { scriptPath: join(folder, 'good.js') }), allowed);
  assert.deepEqual(hook('Workflow', { scriptPath: 'good.js', resumeFromRunId: 'wf_abc123' }, folder), allowed);
  const bad = hook('Workflow', { scriptPath: 'bad.js' }, folder);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /line 1: agent\(\) has no options/);
});

test('the script file wins over an inline script, as it does in the tool', (t) => {
  const folder = scriptFolder(t, { 'bad.js': "await agent('p')\n" });
  assert.equal(hook('Workflow', { scriptPath: join(folder, 'bad.js'), script: modelled }).code, 2);
});

test('a workflow that cannot be read is blocked', (t) => {
  const folder = scriptFolder(t, {});
  const missing = hook('Workflow', { scriptPath: join(folder, 'gone.js') });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /gone\.js cannot be read \(ENOENT\)/);
  const named = hook('Workflow', { name: 'saved-review', script: modelled });
  assert.equal(named.code, 2);
  assert.match(named.stderr, /run by name cannot be read/);
  assert.match(hook('Workflow', {}).stderr, /no script to check/);
  assert.equal(hook('Workflow', undefined).code, 2);
});

test('input the hook cannot read blocks as a tooling fault', () => {
  for (const input of ['', 'not json', 'null']) {
    const { code, stderr } = hookOnInput(input);
    assert.equal(code, 2, input);
    assert.match(stderr, /tooling fault/, input);
  }
});
