import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const releasePath = fileURLToPath(new URL('./release.mjs', import.meta.url));
const packages = ['lint', 'driver/terminal'];
const pluginRepository = 'plugins-fork';
const pluginChecks = ['generate-pstack-harness-trees.mjs', 'check-pstack-links.mjs', 'check-pstack-docs.mjs', 'validate-plugins.mjs'];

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

function makeSource(t) {
  const root = mkdtempSync(join(tmpdir(), 'release source '));
  const live = join(mkdtempSync(join(tmpdir(), 'release target ')), 'live');
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(dirname(live), { recursive: true, force: true });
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
  const release = () => {
    const result = spawnSync(process.execPath, [releasePath, '--source', root, '--to', live], { env: gitEnv, encoding: 'utf8' });
    return { code: result.status, output: result.stdout + result.stderr };
  };
  const pluginGit = (...args) => git('-C', pluginRepository, ...args);
  const withPlugins = () => {
    mkdirSync(join(root, pluginRepository), { recursive: true });
    pluginGit('init', '-q', '-b', 'main');
    for (const script of pluginChecks) write(`${pluginRepository}/scripts/${script}`, '');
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
    write(`${name}/package-lock.json`, JSON.stringify({ ...manifest, lockfileVersion: 3, requires: true, packages: { '': manifest } }));
    write(`${name}/test/sample.test.mjs`, passingTest);
    write(`${name}/marker.txt`, 'one');
  }
  commit('first');
  return { live, write, commit, release, withPlugins, commitPlugins };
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
  source.write(`${pluginRepository}/scripts/check-pstack-links.mjs`, 'process.exit(1);\n');
  source.commitPlugins('break a link');
  const released = source.release();
  assert.equal(released.code, 1, released.output);
  assert.equal(marker(source.live, pluginRepository), 'one', 'the live plugins should still be the first release');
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
