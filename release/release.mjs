#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = [
  'Usage: node release/release.mjs [--source <repo>] [--to <directory>]',
  '',
  'Makes the committed HEAD of <repo> the live copy that git hooks, skills and the plugin marketplace run.',
  'It clones HEAD beside the live copy, installs each package from its lockfile and runs its tests there,',
  'and swaps it in only if every test passes. The copy it replaces is kept at <directory>.prev.',
  'Edits in the working tree are never live; uncommitted changes in a package are refused.',
  'If <repo>/plugins-fork is a git repository, its committed HEAD is released with it after its own checks pass.',
  '',
  '--source  repository to release (default: the one holding this script)',
  '--to      live directory (default: ~/.jstack)',
].join('\n');

const install = 'npm ci --no-audit --no-fund';

const packageChecks = { lint: [install, 'node --test'], 'driver/terminal': [install, 'node --test'] };

const pluginRepository = 'plugins-fork';

const pluginChecks = [
  'node scripts/generate-pstack-harness-trees.mjs --check',
  'node scripts/check-pstack-links.mjs',
  'node scripts/check-pstack-docs.mjs',
  'node scripts/validate-plugins.mjs',
];

function git(...args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

// A test runner that inherits NODE_TEST_CONTEXT skips every file and exits 0.
const { NODE_TEST_CONTEXT: _inherited, ...environment } = process.env;

function succeeds(command, directory) {
  return spawnSync(command, { cwd: directory, shell: true, stdio: 'inherit', env: environment }).status === 0;
}

function remove(directory) {
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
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
  const { values } = parseArgs({ options: { source: { type: 'string' }, to: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const source = resolve(values.source ?? fileURLToPath(new URL('..', import.meta.url)));
  const live = resolve(values.to ?? join(homedir(), '.jstack'));
  const next = `${live}.next`;

  const plugins = join(source, pluginRepository);
  const hasPlugins = existsSync(join(plugins, '.git'));
  const uncommitted = [
    git('-C', source, 'status', '--porcelain', '--', ...Object.keys(packageChecks)),
    hasPlugins ? git('-C', plugins, 'status', '--porcelain') : '',
  ].filter((lines) => lines !== '').join('\n');
  if (uncommitted !== '') {
    console.error(`release: uncommitted changes would not be released; commit them first:\n${uncommitted}`);
    return 1;
  }
  const commit = git('-C', source, 'rev-parse', '--short', 'HEAD');
  const pluginCommit = hasPlugins ? git('-C', plugins, 'rev-parse', '--short', 'HEAD') : 'none (no repository beside the packages)';

  remove(next);
  git('clone', '--quiet', source, next);
  if (hasPlugins) git('clone', '--quiet', plugins, join(next, pluginRepository));
  const checks = { ...packageChecks, ...(hasPlugins ? { [pluginRepository]: pluginChecks } : {}) };
  for (const [name, commands] of Object.entries(checks)) {
    if (commands.every((command) => succeeds(command, join(next, name)))) continue;
    remove(next);
    console.error(`release: ${name} failed its install or its checks; the live copy is unchanged`);
    return 1;
  }
  swapIn(next, live, `${live}.prev`);
  console.log(`released ${commit} with ${pluginRepository} ${pluginCommit} to ${live}`);
  return 0;
}

try {
  process.exit(main());
} catch (error) {
  console.error(`release: error: ${error.message}`);
  process.exit(2);
}
