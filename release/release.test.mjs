import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const releasePath = fileURLToPath(new URL('./release.mjs', import.meta.url));
const packages = ['lint', 'driver/terminal', 'driver/app'];
const pluginRepository = 'plugins-fork';
const pluginCheck = 'scripts/check-release.mjs';

const isolatedHome = mkdtempSync(join(tmpdir(), 'release home '));
writeFileSync(join(isolatedHome, 'gitconfig'), '');
process.on('exit', () => rmSync(isolatedHome, { recursive: true, force: true }));

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: join(isolatedHome, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test Author',
  GIT_AUTHOR_EMAIL: 'author@example.com',
  GIT_COMMITTER_NAME: 'Test Author',
  GIT_COMMITTER_EMAIL: 'author@example.com',
};

const passingTest = "import { test } from 'node:test';\ntest('passes', () => {});\n";
const failingTest = "import { test } from 'node:test';\ntest('fails', () => { throw new Error('planted failure'); });\n";
const skippedTest = "import { test } from 'node:test';\ntest.skip('skipped', () => {});\n";
const lingeringChildTest = [
  "import { test } from 'node:test';",
  "import { spawn } from 'node:child_process';",
  "import { writeFileSync } from 'node:fs';",
  "test('leaves a child running in the clone', () => {",
  "  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' });",
  '  child.unref();',
  '  writeFileSync(process.env.RELEASE_TEST_PID_FILE, String(child.pid));',
  "  throw new Error('planted failure');",
  '});',
  '',
].join('\n');

function emptyLock(manifest) {
  return JSON.stringify({ ...manifest, lockfileVersion: 3, requires: true, packages: { '': manifest } });
}

function makeSource(t) {
  const root = mkdtempSync(join(tmpdir(), 'release source '));
  const live = join(mkdtempSync(join(tmpdir(), 'release target ')), 'live');
  t.after(() => {
    for (const directory of [root, dirname(live)]) rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, env: gitEnv, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  };
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const remove = (path) => rmSync(join(root, path));
  const release = (extraEnvironment = {}) => {
    const result = spawnSync(process.execPath, [releasePath, '--source', root, '--to', live], { env: { ...gitEnv, ...extraEnvironment }, encoding: 'utf8' });
    return { code: result.status, output: result.stdout + result.stderr };
  };
  const pluginGit = (...args) => git('-C', pluginRepository, ...args);
  const withPlugins = () => {
    mkdirSync(join(root, pluginRepository), { recursive: true });
    pluginGit('init', '-q', '-b', 'main');
    write(`${pluginRepository}/${pluginCheck}`, '');
    write(`${pluginRepository}/marker.txt`, 'one');
    commitPlugins('first');
  };
  const commitPlugins = (message) => {
    pluginGit('add', '-A');
    pluginGit('commit', '-q', '-m', message);
  };
  git('init', '-q', '-b', 'main');
  write('.gitignore', `${pluginRepository}/\n`);
  for (const name of packages) {
    const manifest = { name: name.replace('/', '-'), version: '0.0.0', private: true, type: 'module' };
    write(`${name}/package.json`, JSON.stringify(manifest));
    write(`${name}/package-lock.json`, emptyLock(manifest));
    write(`${name}/test/sample.test.mjs`, passingTest);
    write(`${name}/marker.txt`, 'one');
  }
  commit('first');
  return { live, git, write, remove, commit, release, withPlugins, commitPlugins };
}

function marker(directory, name = 'lint') {
  return readFileSync(join(directory, name, 'marker.txt'), 'utf8');
}

test('release: the committed tree becomes the live copy', (t) => {
  const source = makeSource(t);
  const released = source.release();
  assert.equal(released.code, 0, released.output);
  for (const name of packages) assert.equal(marker(source.live, name), 'one');
});

test('release: uncommitted changes in a package are refused, not silently left out', (t) => {
  const source = makeSource(t);
  source.write('lint/marker.txt', 'two');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.match(released.output, /uncommitted/);
  assert.ok(!existsSync(source.live), 'nothing should have been released');
});

test('release: a failing test stops the release and leaves the live copy untouched', (t) => {
  const source = makeSource(t);
  assert.equal(source.release().code, 0);
  source.write('lint/marker.txt', 'two');
  source.write('lint/test/sample.test.mjs', failingTest);
  source.commit('break it');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.equal(marker(source.live), 'one', 'the live copy should still be the first release');
  assert.ok(!existsSync(`${source.live}.next`), 'the rejected candidate should be removed');
});

test('release: the plugin repository beside the packages is released from its own committed HEAD', (t) => {
  const source = makeSource(t);
  source.withPlugins();
  const released = source.release();
  assert.equal(released.code, 0, released.output);
  assert.equal(marker(source.live, pluginRepository), 'one');
});

test('release: uncommitted changes in the plugin repository are refused', (t) => {
  const source = makeSource(t);
  source.withPlugins();
  source.write(`${pluginRepository}/marker.txt`, 'two');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.match(released.output, /uncommitted/);
  assert.ok(!existsSync(source.live), 'nothing should have been released');
});

test('release: a failing plugin check stops the release and leaves the live copy untouched', (t) => {
  const source = makeSource(t);
  source.withPlugins();
  assert.equal(source.release().code, 0);
  source.write(`${pluginRepository}/marker.txt`, 'two');
  source.write(`${pluginRepository}/${pluginCheck}`, 'process.exit(1);\n');
  source.commitPlugins('break a check');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.equal(marker(source.live, pluginRepository), 'one', 'the live plugins should still be the first release');
});

test('release: a package without its manifest is refused before npm can install into a parent folder', (t) => {
  const source = makeSource(t);
  const parent = dirname(source.live);
  const bystander = { name: 'bystander', version: '0.0.0', private: true };
  writeFileSync(join(parent, 'package.json'), JSON.stringify(bystander));
  writeFileSync(join(parent, 'package-lock.json'), emptyLock(bystander));
  mkdirSync(join(parent, 'node_modules', 'kept'), { recursive: true });
  source.remove('lint/package.json');
  source.commit('drop the manifest');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.match(released.output, /package\.json/);
  assert.ok(existsSync(join(parent, 'node_modules', 'kept')), 'npm must not have run in the parent folder');
});

test('release: a package whose tests are skipped or missing is refused', (t) => {
  const source = makeSource(t);
  source.write('lint/test/sample.test.mjs', skippedTest);
  source.commit('skip the test');
  assert.equal(source.release().code, 1, 'a skipped test must stop the release');
  source.remove('lint/test/sample.test.mjs');
  source.commit('delete the test');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.match(released.output, /at least one test/);
  assert.ok(!existsSync(source.live), 'nothing should have been released');
});

test('release: test filters inherited from the environment do not hide a failing test', (t) => {
  const source = makeSource(t);
  source.write('lint/test/sample.test.mjs', failingTest);
  source.commit('break it');
  assert.equal(source.release({ NODE_OPTIONS: '--test-skip-pattern=.' }).code, 1);
  assert.ok(!existsSync(source.live), 'nothing should have been released');
});

test('release: untracked files in a package are refused even when the repository hides them from status', (t) => {
  const source = makeSource(t);
  source.git('config', 'status.showUntrackedFiles', 'no');
  source.write('lint/new.mjs', 'export {};\n');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.match(released.output, /uncommitted/);
});

test('release: a test that leaves a process running in the clone still ends as a refused release', (t) => {
  const source = makeSource(t);
  const pidFile = join(dirname(source.live), 'child.pid');
  source.write('lint/test/sample.test.mjs', lingeringChildTest);
  source.commit('leave a child behind');
  try {
    const released = source.release({ RELEASE_TEST_PID_FILE: pidFile });
    assert.equal(released.code, 1, released.output);
    assert.match(released.output, /unchanged/);
  } finally {
    if (existsSync(pidFile)) process.kill(Number(readFileSync(pidFile, 'utf8')));
  }
});

test('release: a later release replaces the live copy and keeps the one before it', (t) => {
  const source = makeSource(t);
  assert.equal(source.release().code, 0);
  source.write('lint/marker.txt', 'two');
  source.commit('second');
  const released = source.release();
  assert.equal(released.code, 0, released.output);
  assert.equal(marker(source.live), 'two');
  assert.equal(marker(`${source.live}.prev`), 'one');
});
