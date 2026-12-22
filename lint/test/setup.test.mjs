import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliPath, isolatedGitEnv, makeRepo } from './helpers.mjs';

const lintRoot = fileURLToPath(new URL('..', import.meta.url));

const outwardHook = join('bin', 'outward-action-hook.mjs');

const coreOnly = '';

// A tier id the machine sets would decide which full model ids pass, so those are put aside too.
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'JSTACK_SETUP' && !/^ANTHROPIC_DEFAULT_\w+_MODEL$/.test(name)));

const allowed = { code: 0, stderr: '', stdout: '' };

const deployRule = "const deploy = { asks: ({ program, first }) => (program === 'deploy' && first === 'production' ? { does: 'deploys to production', rule: 'A deploy needs your word.' } : null) };";

const withDeploy = `${deployRule}\nexport default (core) => ({ ...core, outwardAction: { ...core.outwardAction, deploy } });\n`;

function scratch(t) {
  const directory = mkdtempSync(join(tmpdir(), 'jstack setup '));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function setupFile(t, text) {
  const path = join(scratch(t), 'setup.mjs');
  writeFileSync(path, text);
  return path;
}

function hook(tool_name, tool_input, { setup, root = lintRoot, bin = outwardHook } = {}) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: process.cwd() });
  const env = setup === undefined ? environment : { ...environment, JSTACK_SETUP: setup };
  const run = spawnSync(process.execPath, [join(root, bin)], { input, encoding: 'utf8', env });
  return { code: run.status, stderr: run.stderr, stdout: run.stdout };
}

function bash(command, options) {
  return hook('Bash', { command }, options);
}

function assertAsks(run, reason) {
  assert.deepEqual([run.code, run.stderr], [0, '']);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(run.stdout).hookSpecificOutput;
  assert.equal(permissionDecision, 'ask');
  assert.match(permissionDecisionReason, reason);
}

function assertBlocks(run, reason) {
  assert.deepEqual([run.code, run.stdout], [2, '']);
  assert.match(run.stderr, reason);
}

test('a setup adds a rule of its own, and the core rules still run beside it', (t) => {
  const setup = setupFile(t, withDeploy);
  assertAsks(bash('deploy production', { setup }), /^outward-action: this command deploys to production\. A deploy needs your word\.$/);
  assert.deepEqual(bash('deploy staging', { setup }), allowed);
  assertAsks(bash('git push --force origin main', { setup }), /overwrites or deletes history on a remote/);
  assert.deepEqual(bash('deploy production', { setup: coreOnly }), allowed);
});

test('a setup drops a core rule by name and keeps the rest', (t) => {
  const setup = setupFile(t, 'export default ({ outwardAction: { noEmDashInGitHubText, ...kept }, ...core }) => ({ ...core, outwardAction: kept });\n');
  const command = 'gh pr create --title "Add import \u2014 first cut"';
  assertBlocks(bash(command, { setup: coreOnly }), /its text has an em dash/);
  assertAsks(bash(command, { setup }), /runs gh pr create/);
  assertBlocks(bash('gh pr create --body "Co-Authored-By: Claude <noreply@anthropic.com>"', { setup }), /credits a code-generation tool/);
});

test('a setup rule can ask about a tool call, and can find fault with the text git or gh sends', (t) => {
  const rules = [
    "const sending = { asksOfTool: (toolName, input) => (toolName === 'mcp__mail__send' && input.to !== 'me' ? { does: 'sends mail', rule: 'Mail needs your word.' } : null) };",
    "const noDrafts = { faultInText: (text, { withGh }) => (withGh && /\\bWIP\\b/.test(text) ? 'it is marked WIP.' : null) };",
    'export default (core) => ({ ...core, outwardAction: { ...core.outwardAction, sending, noDrafts } });',
  ];
  const setup = setupFile(t, rules.join('\n'));
  assertAsks(hook('mcp__mail__send', { to: 'them' }, { setup }), /^outward-action: this call sends mail\. Mail needs your word\.$/);
  assert.deepEqual(hook('mcp__mail__send', { to: 'me' }, { setup }), allowed);
  assertBlocks(bash('gh issue create --title "WIP parser"', { setup }), /it is marked WIP\./);
  assert.deepEqual(bash('git commit -m "WIP parser"', { setup }), allowed);
});

test('a setup that cannot be used blocks the call instead of running without its rules', (t) => {
  const broken = [
    [join(scratch(t), 'absent.mjs'), /outward-action: call blocked because the check itself failed/],
    [setupFile(t, 'export const rules = {};\n'), /must export by default a function that takes the core rules/],
    [setupFile(t, 'export default () => ({});\n'), /returns no [\w, ]*outwardAction; spread the core it is given/],
    [setupFile(t, 'export default (core) => ({ ...core, outwardAction: { ...core.outwardAction, deploy: { ask: () => null } } });\n'), /the outward-action rule deploy must be an object holding one or more of asks, asksOfTool, faultInText/],
    [setupFile(t, 'export default (core) => ({ ...core, outwardAction: { ...core.outwardAction, deploy: { asks: true } } });\n'), /the outward-action rule deploy must be an object/],
    [setupFile(t, 'export default (core) => ({ ...core, outwardAction: { ...core.outwardAction, deploy: {} } });\n'), /the outward-action rule deploy must be an object/],
  ];
  for (const [setup, reason] of broken) assertBlocks(bash('ls', { setup }), reason);
});

test('a checkout runs the setup in its own lint/setup folder, and JSTACK_SETUP set to nothing leaves the core alone', (t) => {
  const root = join(scratch(t), 'lint');
  for (const folder of ['bin', 'src']) cpSync(join(lintRoot, folder), join(root, folder), { recursive: true });
  assert.deepEqual(bash('deploy production', { root }), allowed);
  mkdirSync(join(root, 'setup'));
  writeFileSync(join(root, 'setup', 'index.mjs'), withDeploy);
  assertAsks(bash('deploy production', { root }), /deploys to production/);
  assert.deepEqual(bash('deploy production', { root, setup: coreOnly }), allowed);
});

const linterRules = ['terse-comments', 'no-ai-attribution', 'no-new-markdown', 'no-empty-files', 'no-stray-bytes', 'no-em-dash'];

function repoBreakingEveryLinterRule(t) {
  const repo = makeRepo(t);
  const base = repo.commitAll('base');
  repo.write('a.js', '// The first line of a comment that runs on,\n// and its second line.\nexport const a = 1;\n');
  repo.write('b.txt', 'Co-Authored-By: Claude <noreply@anthropic.com>\n');
  repo.write('notes.md', '# Notes\n');
  repo.write('empty.txt', '');
  repo.write('bom.txt', '\uFEFFtext\n');
  const head = repo.commitAll('Add everything \u2014 all at once');
  return { repo, base, head };
}

function lint(args, setup, input = '') {
  const run = spawnSync(process.execPath, [cliPath, ...args], { input, encoding: 'utf8', env: { ...isolatedGitEnv, JSTACK_SETUP: setup } });
  const rules = new Set([...run.stdout.matchAll(/^[0-9a-f]{7}:.+:\d+: ([a-z-]+): /gm)].map(([, rule]) => rule));
  return { code: run.status, stderr: run.stderr, rules: linterRules.filter((rule) => rules.has(rule)) };
}

test('a setup chooses which linter rules run, and each rule it leaves out stops reporting while the others go on', (t) => {
  const { repo, base } = repoBreakingEveryLinterRule(t);
  const range = ['--range', `${base}..HEAD`, '--repo', repo.root];
  assert.deepEqual(lint(range, coreOnly), { code: 1, stderr: '', rules: linterRules });
  for (const dropped of linterRules) {
    const setup = setupFile(t, `export default (core) => ({ ...core, diffLint: core.diffLint.filter((rule) => rule !== '${dropped}') });\n`);
    assert.deepEqual(lint(range, setup), { code: 1, stderr: '', rules: linterRules.filter((rule) => rule !== dropped) }, dropped);
  }
  assert.deepEqual(lint(range, setupFile(t, 'export default (core) => ({ ...core, diffLint: [] });\n')), { code: 0, stderr: '', rules: [] });
});

test('the commit message check and the pre-push check follow the setup too', (t) => {
  const { repo, head } = repoBreakingEveryLinterRule(t);
  const withoutEmDash = setupFile(t, "export default (core) => ({ ...core, diffLint: core.diffLint.filter((rule) => rule !== 'no-em-dash') });\n");
  const message = join(scratch(t), 'COMMIT_EDITMSG');
  writeFileSync(message, 'Add everything \u2014 all at once\n');
  assert.equal(lint(['--message-file', message], coreOnly).code, 1);
  assert.equal(lint(['--message-file', message], withoutEmDash).code, 0);
  const withoutAttribution = setupFile(t, "export default (core) => ({ ...core, diffLint: core.diffLint.filter((rule) => rule !== 'no-ai-attribution') });\n");
  const push = ['--pre-push', 'origin', '--repo', repo.root];
  const refs = `refs/heads/main ${head} refs/heads/main ${'0'.repeat(40)}\n`;
  assert.deepEqual(lint(push, coreOnly, refs), { code: 1, stderr: '', rules: ['no-ai-attribution'] });
  assert.deepEqual(lint(push, withoutEmDash, refs), { code: 1, stderr: '', rules: ['no-ai-attribution'] });
  assert.deepEqual(lint(push, withoutAttribution, refs), { code: 0, stderr: '', rules: [] });
});

test('a setup that names a rule the linter does not have is an error, not a rule quietly left out', (t) => {
  const { repo } = repoBreakingEveryLinterRule(t);
  const setup = setupFile(t, "export default (core) => ({ ...core, diffLint: [...core.diffLint, 'no-tabs', 'no-emdash'] });\n");
  const { code, stderr } = lint(['--worktree', '--repo', repo.root], setup);
  assert.equal(code, 2);
  assert.match(stderr, /the setup lists no-tabs, no-emdash, which this linter does not have; its rules are terse-comments, no-ai-attribution, no-new-markdown, no-empty-files, no-stray-bytes, no-em-dash/);
  const notAList = lint(['--worktree', '--repo', repo.root], setupFile(t, "export default (core) => ({ ...core, diffLint: 'no-em-dash' });\n"));
  assert.equal(notAList.code, 2);
  assert.match(notAList.stderr, /the setup must give diffLint as a list of rule names/);
});

const agentHook = join('bin', 'agent-model-hook.mjs');

function agentOn(model, setup) {
  return hook('Agent', { prompt: 'p', model }, { setup, bin: agentHook });
}

test('a setup chooses which models need a go for each run', (t) => {
  assertAsks(agentOn('fable', coreOnly), /Agent would start an agent on fable \(model: 'fable'\)/);
  assert.deepEqual(agentOn('opus', coreOnly), allowed);
  const none = setupFile(t, 'export default (core) => ({ ...core, modelsThatNeedAGo: [] });\n');
  assert.deepEqual(agentOn('fable', none), allowed);
  const both = setupFile(t, "export default (core) => ({ ...core, modelsThatNeedAGo: [...core.modelsThatNeedAGo, 'opus'] });\n");
  for (const model of ['opus', 'opus[1m]', 'claude-opus-5-5', 'fable']) assertAsks(agentOn(model, both), /Agent would start an agent on fable or opus \(model: '[\w[\]-]+'\)\. .*your go for this run/);
  assert.deepEqual(agentOn('sonnet', both), allowed);
  const script = "await agent('a', { model: 'sonnet' })\nawait agent('b', { model: 'opus' })";
  assertAsks(hook('Workflow', { script }, { setup: both, bin: agentHook }), /Workflow would start an agent on fable or opus \(line 2, column 7\)/);
  assert.deepEqual(hook('Workflow', { script }, { setup: coreOnly, bin: agentHook }), allowed);
  assertBlocks(hook('Agent', { prompt: 'p' }, { setup: none, bin: agentHook }), /the call sets no model/);
  assertBlocks(agentOn('sonnet', setupFile(t, "export default (core) => ({ ...core, modelsThatNeedAGo: 'fable' });\n")), /the setup must give modelsThatNeedAGo as a list of tiers/);
});
