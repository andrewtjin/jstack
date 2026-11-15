import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRepo } from './helpers.mjs';

const fixturesRoot = fileURLToPath(new URL('./fixtures/real/', import.meta.url));
const fixtureSuffix = '.fixture';

function restoreFixtureNames(repo) {
  for (const entry of readdirSync(repo.root, { recursive: true })) {
    if (entry.endsWith(fixtureSuffix)) renameSync(join(repo.root, entry), join(repo.root, entry.slice(0, -fixtureSuffix.length)));
  }
}

function lintVariant(t, variantDirectory) {
  const repo = makeRepo(t);
  const stage = (name) => {
    if (existsSync(join(variantDirectory, name))) repo.copyTree(join(variantDirectory, name));
    restoreFixtureNames(repo);
  };
  stage('base');
  const base = repo.commitAll('base');
  stage('change');
  const messagePath = join(variantDirectory, 'message.txt');
  repo.commitAll(existsSync(messagePath) ? readFileSync(messagePath, 'utf8') : 'change');
  const result = repo.run('--range', `${base}..HEAD`);
  const findings = result.stdout.split('\n')
    .map((line) => line.match(/^[0-9a-f]{7}:(.+):(\d+): ([a-z-]+): /))
    .filter(Boolean)
    .map(([, path, line, rule]) => `${path}:${line}:${rule}`);
  return { ...result, findings };
}

for (const rule of readdirSync(fixturesRoot)) {
  const source = JSON.parse(readFileSync(join(fixturesRoot, rule, 'source.json'), 'utf8'));

  const origin = source.synthetic ? `violation rebuilt from the ${source.repo} lesson records` : `real past violation from ${source.repo} ${source.commit.slice(0, 7)}`;

  test(`${rule}: ${origin} fails`, (t) => {
    const { code, findings, stdout } = lintVariant(t, join(fixturesRoot, rule, 'violation'));
    assert.equal(code, 1, stdout);
    assert.deepEqual(findings, source.expected);
  });

  test(`${rule}: corrected version passes`, (t) => {
    const { code, findings, stdout } = lintVariant(t, join(fixturesRoot, rule, 'corrected'));
    assert.deepEqual(findings, [], stdout);
    assert.equal(code, 0, stdout);
  });
}
