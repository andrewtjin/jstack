import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hookPath = fileURLToPath(new URL('../bin/agent-model-hook.mjs', import.meta.url));

const noTiers = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^ANTHROPIC_DEFAULT_\w+_MODEL$/.test(name))), JSTACK_SETUP: '' };

const tiers = { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5', ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5-5' };

function hookOnInput(input, env = {}) {
  const run = spawnSync(process.execPath, [hookPath], { input, encoding: 'utf8', env: { ...noTiers, ...env } });
  return { code: run.status, stderr: run.stderr, stdout: run.stdout };
}

function hook(tool_name, tool_input, cwd = process.cwd(), env = {}) {
  return hookOnInput(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }), env);
}

const allowed = { code: 0, stderr: '', stdout: '' };

function workflow(script, env = {}) {
  return hook('Workflow', { script }, process.cwd(), env);
}

function assertAsks(run, reason) {
  assert.deepEqual([run.code, run.stderr], [0, '']);
  const { hookEventName, permissionDecision, permissionDecisionReason } = JSON.parse(run.stdout).hookSpecificOutput;
  assert.deepEqual([hookEventName, permissionDecision], ['PreToolUse', 'ask']);
  assert.match(permissionDecisionReason, reason);
}

function assertBlocked(script, message) {
  const { code, stderr } = workflow(script);
  assert.equal(code, 2, script);
  assert.match(stderr, message, script);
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
  (result) => parallel([() => agent('verify', { "model": "claude-opus-5-5" })]),
)
return { found, agent: found.agent }
`;

test('an Agent call that names its model passes', () => {
  for (const model of ['haiku', 'sonnet', 'opus', 'claude-opus-5-5', 'opus[1m]']) assert.deepEqual(hook('Agent', { description: 'd', prompt: 'p', model }), allowed, model);
  assert.deepEqual(hook('Task', { description: 'd', prompt: 'p', model: 'sonnet' }), allowed);
});

test('an Agent call without a model is blocked and told what to add', () => {
  for (const input of [{ description: 'd', prompt: 'p' }, { prompt: 'p', model: '' }, { prompt: 'p', model: ' ' }, { prompt: 'p', model: null }, undefined]) {
    const { code, stderr } = hook('Agent', input);
    assert.equal(code, 2);
    assert.match(stderr, /Agent blocked/);
    assert.match(stderr, /sets no model/);
    assert.match(stderr, /add model: 'haiku', 'sonnet' or 'opus'/);
  }
  assert.equal(hook('Task', { prompt: 'p' }).code, 2);
});

test('a model value that names no model is blocked', () => {
  for (const model of ['inherit', 'default', 'Opus', 'sonet']) {
    const { code, stderr } = hook('Agent', { prompt: 'p', model });
    assert.equal(code, 2, model);
    assert.match(stderr, new RegExp(`'${model}' is not a model name`));
  }
  assertBlocked("await agent('p', { model: 'inherit' })", /'inherit' is not a model name/);
});

test('a fork is blocked even with a model, and is not told to set one', () => {
  const { code, stderr } = hook('Agent', { prompt: 'p', subagent_type: 'fork', model: 'haiku' });
  assert.equal(code, 2);
  assert.match(stderr, /fork always runs on the caller's model/);
  assert.doesNotMatch(stderr, /add model/);
});

test('an agent on fable is not blocked but put to the user, since each fable run needs its own go', () => {
  for (const model of ['fable', 'fable[1m]', 'claude-fable-5-2']) assertAsks(hook('Agent', { prompt: 'p', model }), /Agent would start an agent on fable.*usage cap.*your go for this run/);
  assertAsks(workflow("await agent('a', { model: 'sonnet' })\nawait agent('b', { model: 'fable' })"), /Workflow would start an agent on fable \(line 2, column 7\)/);
  assertAsks(workflow("await agent('p', { model: hard ? 'fable' : 'sonnet' })"), /line 1, column 7/);
  assertAsks(workflow("await agent('p', { model: hard ? 'sonnet' : 'fable' })"), /line 1, column 7/);
  assertAsks(workflow("const TOP = 'claude-fable-5-2'\nawait agent('p', { model: TOP })"), /line 2, column 7/);
});

test('a fault in the call blocks before fable is asked about', () => {
  const { code, stdout, stderr } = workflow("await agent('a')\nawait agent('b', { model: 'fable' })");
  assert.deepEqual([code, stdout], [2, '']);
  assert.match(stderr, /line 1, column 7: agent\(\) has no options/);
  assert.equal(hook('Agent', { prompt: 'p', subagent_type: 'fork', model: 'fable' }).code, 2);
});

test("a full id that is not the tier's model on this machine is blocked and told to name the tier", () => {
  const told = /'claude-opus-4-8' is not the opus this machine runs \(claude-opus-5-5\); write model: 'opus'/;
  const agent = hook('Agent', { prompt: 'p', model: 'claude-opus-4-8' }, process.cwd(), tiers);
  assert.equal(agent.code, 2);
  assert.match(agent.stderr, told);
  for (const script of ["await agent('p', { model: 'claude-opus-4-8' })", "const OLD = 'claude-opus-4-8'\nawait agent('p', { model: OLD })", "await agent('p', { model: hard ? 'opus' : 'claude-opus-4-8[1m]' })"]) {
    const run = workflow(script, tiers);
    assert.equal(run.code, 2, script);
    assert.match(run.stderr, /is not the opus this machine runs/, script);
  }
});

test("the tier's own id passes, and so does any id for a tier this machine does not set", () => {
  for (const model of ['claude-opus-5-5', 'claude-opus-5-5[1m]', 'claude-sonnet-5-5', 'claude-haiku-4-5', 'opus']) assert.deepEqual(hook('Agent', { prompt: 'p', model }, process.cwd(), tiers), allowed, model);
  assert.deepEqual(hook('Agent', { prompt: 'p', model: 'claude-opus-4-8' }), allowed);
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

test('an agent() without options or without a model is blocked with its place', () => {
  assertBlocked("const a = 1\nconst r = await agent('find bugs')\n", /Workflow blocked[^]*line 2, column 17: agent\(\) has no options/);
  assertBlocked("await agent('find bugs', { label: 'x', schema: {} })", /line 1, column 7: agent\(\) sets no model/);
  for (const options of ["{ models: 'opus' }", "{ modelName: 'opus' }", "{ ['model']: 'opus' }"]) assertBlocked(`await agent('p', ${options})`, /sets no model/);
});

test('every unmodelled agent() is listed with its own place', () => {
  const lines = workflow("await agent('a')\nawait agent('b', { model: 'opus' })\nawait agent('c', { label: 'c' })\n").stderr;
  assert.match(lines, /line 1, /);
  assert.doesNotMatch(lines, /line 2, /);
  assert.match(lines, /line 3, /);
  const script = "await agent('a', { model: 'opus' }); await agent('b', { label: 'b' }); await agent('c', { model: 'haiku' })";
  const columns = [...workflow(script).stderr.matchAll(/line 1, column (\d+): /g)].map((match) => Number(match[1]));
  assert.deepEqual(columns, [script.indexOf("agent('b'") + 1]);
});

test('a long list of problems is cut short', () => {
  const { stderr } = workflow("await agent('p')\n".repeat(25));
  assert.equal(stderr.match(/line \d+, /g).length, 20);
  assert.match(stderr, /and 5 more/);
});

test('a model that is not fixed in the call is blocked and told what passes', () => {
  const options = ['{ model: tier }', '{ model }', '{ model: item.model }', '{ model: `${tier}` }', '{ model: undefined }', "{ model: fast ? 'haiku' : tier }", "{ model: 'opus', model: args.tier }", '{ model: pick() }', '{ model: TIERS[i] }', "{ model: args.tier || 'haiku' }", "{ model() { return 'opus' } }"];
  for (const written of options) assertBlocked(`await agent('p', ${written})`, /line 1, column 7: the model is not fixed; .*a choice between those/);
  assertBlocked("await agent('p', { model: '' })", /'' is not a model name/);
});

test('a choice between literal models passes', () => {
  assert.deepEqual(workflow("await agent('p', { model: hard ? 'opus' : ('sonnet') })"), allowed);
  assert.deepEqual(workflow("await agent('p', { model: `haiku` })"), allowed);
});

test('a top-level const set to a model name counts as fixed', () => {
  assert.deepEqual(workflow("const OPUS = 'claude-opus-5-5'\nexport const FAST = 'haiku'\nawait agent('p', { model: OPUS })\nawait agent('q', { model: hard ? OPUS : FAST })"), allowed);
  assert.deepEqual(workflow("const model = 'opus'\nawait agent('p', { label: 'x', model })"), allowed);
});

test('a name that is not a top-level const set to a model name is blocked', () => {
  const scripts = [
    "let TIER = 'opus'\nawait agent('p', { model: TIER })",
    "const TIER = args.model\nawait agent('p', { model: TIER })",
    "const OPUS = 'opus'\nconst TIER = OPUS\nawait agent('p', { model: TIER })",
    "const TIER = ''\nawait agent('p', { model: TIER })",
    "const TIER = 'inherit'\nawait agent('p', { model: TIER })",
    "{ const TIER = 'opus' }\nawait agent('p', { model: TIER })",
    "if (true) { const args = 'opus' }\nawait agent('p', { model: args })",
    "{ const undefined = 'opus' }\nawait agent('p', { model: undefined })",
  ];
  for (const script of scripts) assertBlocked(script, /the model is not fixed/);
});

test('a const whose name is declared again is blocked and told why', () => {
  const scripts = [
    "const TIER = 'opus'\nconst run = (TIER) => agent('p', { model: TIER })\nawait run(undefined)",
    "const TIER = 'opus'\nfor (const { TIER } of rows) await agent('p', { model: TIER })",
    "const TIER = 'opus'\nfunction f() { function TIER() {}\n return agent('p', { model: TIER }) }",
    "const TIER = 'opus'\nawait (async function TIER() { return agent('p', { model: TIER }) })()",
    "const TIER = 'opus'\n{ class TIER {}\n await agent('p', { model: TIER }) }",
  ];
  for (const script of scripts) assertBlocked(script, /TIER is declared more than once/);
});

test('options that are not written out in the call are blocked', () => {
  for (const call of ["agent('p', options)", "agent('p', ...rest)", "agent(...all)", "agent('p', withModel({ label: 'x' }))"]) assertBlocked(`await ${call}`, /agent\(\)/);
  assertBlocked("const A = (p, opts) => agent('G ' + p, opts)\nawait A('x', { model: 'opus' })", /not written out in the call.*pass an object literal/);
});

test('nothing after the model may replace it', () => {
  assert.deepEqual(workflow("await agent('p', { ...options, ['label']: 'x', model: 'sonnet' })"), allowed);
  for (const options of ["{ model: 'sonnet', ...options }", "{ model: 'opus', label: 'x', ...args.opts }", "{ model: 'opus', ['model']: undefined }", "{ model: 'opus', ['mod' + 'el']: undefined }"]) {
    assertBlocked(`await agent('p', ${options})`, /put model last/);
  }
});

test('agent or workflow handed on as a value is blocked', () => {
  for (const script of ['await parallel(items.map(agent))', 'const run = agent\nawait run("p")', 'await agent.call(null, "p")', 'const tools = { agent }', '(agent)("p")']) {
    assertBlocked(script, /agent is handed on instead of called.*call agent\(\) directly/);
  }
  for (const script of ["await pipeline(['child'], workflow)", "const run = workflow\nawait run('child')", "await workflow.call(null, 'child')"]) {
    assertBlocked(script, /workflow is handed on instead of called/);
  }
});

test('other things called agent are left alone', () => {
  assert.deepEqual(workflow("const row = { agent: 'x', workflow: 1 }\nlog(row.agent, row.workflow)\nconst { agent: who } = row\n// agent('p')\nlog('agent(p)', /agent\\(/)"), allowed);
  assert.deepEqual(workflow("for (const agent of [{ role: 'a' }]) log(agent.role)"), allowed);
  assert.deepEqual(workflow('agent: for (;;) { break agent }'), allowed);
});

test('a child workflow is blocked, since its script is not read', () => {
  assertBlocked("await workflow('saved-review', { target: 'x' })", /line 1, column 7: workflow\(\) starts agents/);
  assertBlocked("await workflow({ scriptPath: 'child.js' })", /workflow\(\) starts agents/);
});

test('a script file is read and judged like an inline script', (t) => {
  const folder = scriptFolder(t, { 'good.js': modelled, 'bad.js': "await agent('p')\n" });
  assert.deepEqual(hook('Workflow', { scriptPath: join(folder, 'good.js') }), allowed);
  assert.deepEqual(hook('Workflow', { scriptPath: 'good.js', resumeFromRunId: 'wf_abc123' }, folder), allowed);
  const bad = hook('Workflow', { scriptPath: 'bad.js' }, folder);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /line 1, column 7: agent\(\) has no options/);
});

test('the script file wins over an inline script, as it does in the tool', (t) => {
  const folder = scriptFolder(t, { 'bad.js': "await agent('p')\n" });
  assert.equal(hook('Workflow', { scriptPath: join(folder, 'bad.js'), script: modelled }).code, 2);
});

test('a workflow that cannot be read is blocked and not told to set a model', (t) => {
  const folder = scriptFolder(t, {});
  const missing = hook('Workflow', { scriptPath: join(folder, 'gone.js') });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /gone\.js cannot be read \(ENOENT\)/);
  assert.match(hook('Workflow', { scriptPath: folder }).stderr, /cannot be read \(EISDIR\)/);
  const named = hook('Workflow', { name: 'saved-review', script: modelled });
  assert.equal(named.code, 2);
  assert.match(named.stderr, /run by name cannot be read.*scriptPath/);
  assert.doesNotMatch(named.stderr, /'haiku'/);
  assert.match(hook('Workflow', {}).stderr, /no script to check/);
  assert.match(hook('Workflow', undefined).stderr, /no script to check/);
});

test('input the hook cannot read blocks as a tooling fault', () => {
  for (const input of ['', 'not json', 'null', '{}', '[]', '42', '{"tool_name":7}']) {
    const { code, stderr } = hookOnInput(input);
    assert.equal(code, 2, input);
    assert.match(stderr, /tooling fault/, input);
  }
});
