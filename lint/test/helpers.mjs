import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const cliPath = fileURLToPath(new URL('../bin/diff-lint.mjs', import.meta.url));

const isolatedHome = mkdtempSync(join(tmpdir(), 'diff lint home '));
writeFileSync(join(isolatedHome, 'gitconfig'), '');
process.on('exit', () => rmSync(isolatedHome, { recursive: true, force: true }));

export const isolatedGitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: join(isolatedHome, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test Author',
  GIT_AUTHOR_EMAIL: 'author@example.com',
  GIT_COMMITTER_NAME: 'Test Author',
  GIT_COMMITTER_EMAIL: 'author@example.com',
  DIFF_LINT_LOG: join(isolatedHome, 'lint.jsonl'),
  JSTACK_SETUP: '',
};

export function runCli(args, options = {}) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: options.cwd ?? process.cwd(),
    env: { ...isolatedGitEnv, ...options.env },
    encoding: 'utf8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function makeRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'diff lint repo '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, env: isolatedGitEnv, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
    return result.stdout;
  };
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const copyTree = (sourceDirectory) => cpSync(sourceDirectory, root, { recursive: true });
  const commitAll = (message) => {
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD').trim();
  };
  const run = (...args) => runCli([...args, '--repo', root]);
  git('init', '-q', '-b', 'main');
  return { root, git, write, copyTree, commitAll, run };
}
