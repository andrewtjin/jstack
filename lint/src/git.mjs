import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allLines, parseDiff } from './diff.mjs';

const diffOptions = ['--no-color', '--no-ext-diff', '--no-textconv', '-M'];

function runGit(root, args, input) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30, input });
  if (result.error) throw new Error(`could not run git: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

export function repositoryRoot(repo) {
  if (!existsSync(repo)) throw new Error(`repository path does not exist: ${repo}`);
  return runGit(repo, ['rev-parse', '--show-toplevel']).trim();
}

function emptyTree(root) {
  return runGit(root, ['hash-object', '-t', 'tree', '--stdin'], '').trim();
}

function baseCommit(root) {
  const head = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: root, encoding: 'utf8' });
  return head.status === 0 ? head.stdout.trim() : emptyTree(root);
}

function snapshotBlob(root, spec) {
  const object = spawnSync('git', ['rev-parse', '--verify', '--quiet', spec], { cwd: root, encoding: 'utf8' });
  return object.status === 0 ? runGit(root, ['cat-file', 'blob', object.stdout.trim()]) : null;
}

function worktreeFile(root, path) {
  return existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null;
}

function diffFiles(root, revisions, readContent) {
  const nameStatus = runGit(root, ['diff', ...diffOptions, '--name-status', '-z', ...revisions]);
  const patch = runGit(root, ['diff', ...diffOptions, '--unified=0', ...revisions]);
  return parseDiff(nameStatus, patch).map((file) => ({ ...file, read: () => readContent(file.path) }));
}

function untrackedFiles(root) {
  return runGit(root, ['ls-files', '--others', '--exclude-standard', '-z'])
    .split('\0')
    .filter((path) => path !== '' && !path.endsWith('/'))
    .map((path) => ({ path, content: readFileSync(join(root, path), 'utf8') }))
    .map(({ path, content }) => {
      const binary = content.includes('\0');
      return { status: 'A', path, added: binary ? new Map() : allLines(content), binary, read: () => content };
    });
}

function stagedUnit(root) {
  const files = diffFiles(root, ['--cached', baseCommit(root)], (path) => runGit(root, ['cat-file', 'blob', `:0:${path}`]));
  return { commit: null, message: null, files, readSnapshot: (path) => snapshotBlob(root, `:0:${path}`) };
}

function worktreeUnit(root) {
  const tracked = diffFiles(root, [baseCommit(root)], (path) => readFileSync(join(root, path), 'utf8'));
  return { commit: null, message: null, files: [...tracked, ...untrackedFiles(root)], readSnapshot: (path) => worktreeFile(root, path) };
}

function commitUnit(root, commit) {
  const [, ...parents] = runGit(root, ['rev-list', '--parents', '-n', '1', commit]).trim().split(' ');
  const message = runGit(root, ['log', '-1', '--format=%B', commit]);
  const readSnapshot = (path) => snapshotBlob(root, `${commit}:${path}`);
  if (parents.length > 1) return { commit, message, files: [], readSnapshot };
  const parent = parents[0] ?? emptyTree(root);
  const files = diffFiles(root, [parent, commit], (path) => runGit(root, ['cat-file', 'blob', `${commit}:${path}`]));
  return { commit, message, files, readSnapshot };
}

const zeroSha = /^0+$/;

function commitExists(root, sha) {
  return spawnSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: root }).status === 0;
}

export function outgoingUnits(root, remote, refUpdates) {
  const commits = new Set();
  for (const line of refUpdates.split('\n')) {
    const [, localSha, , remoteSha] = line.trim().split(' ');
    if (localSha === undefined || zeroSha.test(localSha)) continue;
    const remoteHas = !zeroSha.test(remoteSha) && commitExists(root, remoteSha) ? [`^${remoteSha}`] : ['--not', `--remotes=${remote}`];
    for (const commit of runGit(root, ['rev-list', '--reverse', localSha, ...remoteHas]).split('\n').filter(Boolean)) commits.add(commit);
  }
  return [...commits].map((commit) => commitUnit(root, commit));
}

export function collectUnits(root, mode, range) {
  if (mode === 'staged') return [stagedUnit(root)];
  if (mode === 'worktree') return [worktreeUnit(root)];
  const commits = runGit(root, ['rev-list', '--reverse', '--end-of-options', range]).split('\n').filter(Boolean);
  return commits.map((commit) => commitUnit(root, commit));
}
