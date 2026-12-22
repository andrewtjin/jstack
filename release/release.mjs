#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = [
  'Usage: node release/release.mjs [--source <repo>] [--to <directory>] [--without-setup]',
  '',
  'Makes the committed HEAD of <repo> the live copy that git hooks, skills and the plugin marketplace run.',
  'It clones HEAD beside the live copy, installs each package from its lockfile and runs its tests there,',
  'and swaps it in only if every test ran and passed. The copy it replaces is kept at <directory>.prev.',
  'The plugin in <repo>/plugins-fork is released with them once its own checks pass in the clone.',
  'Edits in the working tree are never live; uncommitted or untracked files in a package or the plugin are refused.',
  '',
  '--source  repository to release (default: the one holding this script)',
  '--to      live directory (default: ~/.jstack)',
  '',
  'A tree with no lint/setup is refused over a live copy that has one, since the rules that setup adds would stop running:',
  'release from the branch that holds the setup. --without-setup releases it anyway.',
].join('\n');

const packages = ['lint', 'driver/terminal', 'driver/app'];

const pluginFolder = 'plugins-fork';

const pluginCheck = 'node scripts/check-release.mjs';

const setupFolder = 'lint/setup';

// An inherited NODE_TEST_CONTEXT or NODE_OPTIONS can make the test runner skip tests and still exit 0.
const { NODE_TEST_CONTEXT: _context, NODE_OPTIONS: _options, ...environment } = process.env;

function git(...args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function succeeds(command, directory) {
  return spawnSync(command, { cwd: directory, shell: true, stdio: 'inherit', env: environment }).status === 0;
}

function everyTestRanAndPassed(directory) {
  const run = spawnSync('node --test --test-reporter=tap', { cwd: directory, shell: true, encoding: 'utf8', env: environment, maxBuffer: Infinity });
  const output = run.stdout ?? '';
  process.stdout.write(output);
  process.stderr.write(run.stderr ?? '');
  const count = (label) => Number([...output.matchAll(new RegExp(`^# ${label} (\\d+)\\r?$`, 'gm'))].at(-1)?.[1]);
  if (run.status !== 0) return false;
  if (count('tests') > 0 && count('pass') === count('tests')) return true;
  console.error(`release: ${count('pass')} of ${count('tests')} tests passed in ${directory}; a release needs at least one test and none skipped`);
  return false;
}

function packageIsReleasable(directory) {
  if (!['package.json', 'package-lock.json'].every((name) => existsSync(join(directory, name)))) {
    console.error(`release: ${directory} lacks package.json or package-lock.json; npm would install into a parent folder instead`);
    return false;
  }
  return succeeds('npm ci --no-audit --no-fund', directory) && everyTestRanAndPassed(directory);
}

function firstFailure(next) {
  for (const name of packages) if (!packageIsReleasable(join(next, name))) return name;
  if (!succeeds(pluginCheck, join(next, pluginFolder))) return pluginFolder;
  return null;
}

function remove(directory) {
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function discard(next) {
  try {
    remove(next);
  } catch (error) {
    console.error(`release: could not remove ${next} (${error.code}); a process a test started may still be running in it`);
  }
}

function swapIn(next, live, previous) {
  remove(previous);
  const hadLive = existsSync(live);
  if (hadLive) renameSync(live, previous);
  try {
    renameSync(next, live);
  } catch (error) {
    if (hadLive) renameSync(previous, live);
    throw error;
  }
}

function main() {
  const { values } = parseArgs({ options: { source: { type: 'string' }, to: { type: 'string' }, 'without-setup': { type: 'boolean' }, help: { type: 'boolean' } } });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const source = resolve(values.source ?? fileURLToPath(new URL('..', import.meta.url)));
  const live = resolve(values.to ?? join(homedir(), '.jstack'));
  const next = `${live}.next`;

  const uncommitted = git('-C', source, 'status', '--porcelain', '--untracked-files=all', '--', ...packages, pluginFolder);
  if (uncommitted !== '') {
    console.error(`release: uncommitted changes would not be released; commit them first:\n${uncommitted}`);
    return 1;
  }

  remove(next);
  git('clone', '--quiet', source, next);
  const commit = git('-C', next, 'rev-parse', '--short', 'HEAD');

  if (!values['without-setup'] && existsSync(join(live, setupFolder)) && !existsSync(join(next, setupFolder))) {
    discard(next);
    console.error(`release: the live copy runs a setup (${setupFolder}) and ${commit} has none, so the rules it adds would stop running; release from the branch that holds the setup, or pass --without-setup`);
    return 1;
  }

  const failed = firstFailure(next);
  if (failed !== null) {
    discard(next);
    console.error(`release: ${failed} failed its install or its checks at ${commit}; the live copy is unchanged`);
    return 1;
  }
  swapIn(next, live, `${live}.prev`);
  console.log(`released ${commit} to ${live}`);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`release: error: ${error.message}`);
  process.exitCode = 2;
}
