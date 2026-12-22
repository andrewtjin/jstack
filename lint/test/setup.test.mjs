import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const lintRoot = fileURLToPath(new URL('..', import.meta.url));

const outwardHook = join('bin', 'outward-action-hook.mjs');

const coreOnly = '';

const { JSTACK_SETUP: _inherited, ...environment } = process.env;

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
