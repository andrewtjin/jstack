import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.dirname(import.meta.dirname);
const cli = path.join(root, 'bin', 'term.mjs');
const menu = path.join(root, 'test', 'fixtures', 'menu');
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'term-test-'));
const node = process.execPath;

const term = (...args) =>
  spawnSync(node, [cli, '--state-dir', stateDir, ...args], { encoding: 'utf8', timeout: 30000 });

const ok = (...args) => {
  const r = term(...args);
  assert.equal(r.status, 0, `term ${args.join(' ')}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
  return r.stdout;
};

const info = (name) => JSON.parse(ok('screen', name, '--json'));

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

const untilExited = (name) => {
  const deadline = Date.now() + 10000;
  for (let s = info(name); Date.now() < deadline; s = info(name)) if (s.exited) return s;
  assert.fail(`${name} did not exit`);
};

after(() => {
  for (const file of fs.readdirSync(stateDir)) if (file.endsWith('.json')) term('stop', path.basename(file, '.json'));
  fs.rmSync(stateDir, { recursive: true, force: true });
});

test('drives the node REPL line by line', () => {
  ok('start', 'repl', '--', node, '-i');
  ok('wait', 'repl', '--text', '>');
  ok('send', 'repl', '--text', '1+1', '--enter');
  ok('wait', 'repl', '--text', '> 1+1\n2');
  const s = info('repl');
  assert.ok(s.lines.includes('2'), s.lines.join('\n'));
  assert.ok(alive(s.pid));
  ok('stop', 'repl');
  assert.equal(alive(s.pid), false);
  assert.equal(term('screen', 'repl').status, 2);
});

test('renders a cursor-addressed menu and moves the highlight with arrow keys', () => {
  ok('start', 'menu', '--cols', '40', '--rows', '12', '--', node, menu);
  ok('wait', 'menu', '--text', 'Menu');
  const before = info('menu');
  assert.deepEqual(before.lines.slice(2, 8), ['    Menu', '', '    > Apple', '      Banana', '      Cherry', '      Date']);
  assert.deepEqual(before.size, { cols: 40, rows: 12 });
  ok('send', 'menu', '--key', 'Down', '--key', 'Down', '--key', 'Enter');
  ok('wait', 'menu', '--text', 'Selected: Cherry');
  const lines = info('menu').lines;
  assert.deepEqual(lines.slice(4, 10), ['      Apple', '      Banana', '    > Cherry', '      Date', '', '    Selected: Cherry']);
  const pid = info('menu').pid;
  ok('stop', 'menu');
  assert.equal(alive(pid), false);
});

test('two sessions do not see each other', () => {
  ok('start', 'a', '--', node, '-i');
  ok('start', 'b', '--', node, '-i');
  ok('wait', 'a', '--text', '>');
  ok('wait', 'b', '--text', '>');
  ok('send', 'a', '--text', "'from'+'A'", '--enter');
  ok('send', 'b', '--text', "'from'+'B'", '--enter');
  ok('wait', 'a', '--text', "'fromA'");
  ok('wait', 'b', '--text', "'fromB'");
  const a = ok('screen', 'a');
  const b = ok('screen', 'b');
  assert.ok(!a.includes('B'), a);
  assert.ok(!b.includes("'A'") && !b.includes('fromA'), b);
  ok('stop', 'a');
  ok('stop', 'b');
});

test('stop kills the processes the program started', () => {
  // On Windows a detached child has no console, so only the tree kill can end it, not console close.
  const options = JSON.stringify({ detached: process.platform === 'win32', stdio: 'ignore' });
  const script = `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], ${options});`
    + "console.log('child ' + c.pid); setInterval(() => {}, 1000);";
  ok('start', 'tree', '--', node, '-e', script);
  ok('wait', 'tree', '--text', 'child ');
  const s = info('tree');
  const grandchild = Number(s.lines.join('\n').match(/child (\d+)/)[1]);
  assert.ok(alive(s.pid) && alive(grandchild));
  ok('stop', 'tree');
  assert.equal(alive(s.pid), false);
  assert.equal(alive(grandchild), false);
});

test('wait times out with exit 1 and prints the last screen', () => {
  ok('start', 'idle', '--', node, '-i');
  ok('wait', 'idle', '--text', '>');
  const started = Date.now();
  const r = term('wait', 'idle', '--text', 'never appears', '--timeout', '500');
  assert.equal(r.status, 1);
  assert.ok(Date.now() - started >= 500);
  assert.match(r.stdout, /Welcome to Node\.js/);
  ok('stop', 'idle');
});

test('stop succeeds after the program exited and screen reports the exit code', () => {
  ok('start', 'done', '--', node, '-e', "console.log('bye'); process.exit(7)");
  const s = untilExited('done');
  assert.equal(s.exitCode, 7);
  assert.match(s.lines.join('\n'), /bye/);
  assert.equal(term('send', 'done', '--text', 'x').status, 2);
  ok('stop', 'done');
  assert.equal(term('screen', 'done').status, 2);
});

test('stop removes a session whose host is gone', () => {
  ok('start', 'orphan', '--', node, '-i');
  const { hostPid } = JSON.parse(fs.readFileSync(path.join(stateDir, 'orphan.json'), 'utf8'));
  process.kill(hostPid);
  const deadline = Date.now() + 5000;
  while (alive(hostPid) && Date.now() < deadline);
  assert.match(ok('list'), /^orphan\t-\tunreachable$/m);
  assert.match(ok('stop', 'orphan'), /no longer running/);
  assert.equal(term('screen', 'orphan').status, 2);
});

test('unknown session exits 2 and says what to do', () => {
  for (const args of [['screen', 'nope'], ['send', 'nope', '--text', 'x'], ['wait', 'nope', '--text', 'x'], ['stop', 'nope']]) {
    const r = term(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /No session named "nope".*term\.mjs (list|start)/s);
  }
});

test('usage errors exit 2', () => {
  assert.equal(term().status, 2);
  assert.equal(term('bogus').status, 2);
  assert.equal(term('start', 'x').status, 2);
  assert.equal(term('send', 'x', '--key', 'NotAKey').status, 2);
  assert.equal(term('wait', 'x').status, 2);
  assert.equal(term('start', 'bad/name', '--', node).status, 2);
});

test('a missing program fails start and leaves no session', () => {
  const r = term('start', 'nocmd', '--', 'definitely-not-a-program-xyz');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot start definitely-not-a-program-xyz/);
  assert.equal(term('screen', 'nocmd').status, 2);
});

test('start finds a program on PATH by its name alone', () => {
  const inheritedPath = process.env.PATH;
  process.env.PATH = [path.dirname(node), inheritedPath].join(path.delimiter);
  try {
    ok('start', 'named', '--', path.basename(node), '-i');
  } finally {
    process.env.PATH = inheritedPath;
  }
  ok('wait', 'named', '--text', '>');
  ok('stop', 'named');
});

test('help exits 0 and lists every command', () => {
  const out = ok('--help');
  for (const word of ['start', 'send', 'wait', 'screen', 'stop', 'list', 'Ctrl-C', '--state-dir']) assert.ok(out.includes(word), word);
});

test('list shows running sessions', () => {
  ok('start', 'listed', '--', node, '-i');
  assert.match(ok('list'), /^listed\t\d+\trunning$/m);
  ok('stop', 'listed');
  assert.doesNotMatch(ok('list'), /listed/);
});

test('Ctrl-C interrupts a looping program', () => {
  ok('start', 'loop', '--', node, '-e', "console.log('looping'); for (;;) {}");
  ok('wait', 'loop', '--text', 'looping');
  assert.equal(info('loop').exited, false);
  ok('send', 'loop', '--key', 'Ctrl-C');
  const s = untilExited('loop');
  assert.notEqual(s.exitCode, 0);
  ok('stop', 'loop');
});
