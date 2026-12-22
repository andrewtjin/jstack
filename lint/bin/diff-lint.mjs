#!/usr/bin/env node
const exitCodeWhenTheLinterItselfFails = 2;

try {
  const [{ run }, { loadSetup }] = await Promise.all([import('../src/cli.mjs'), import('../src/setup.mjs')]);
  process.exitCode = run(process.argv.slice(2), (await loadSetup()).diffLint);
} catch (error) {
  process.stderr.write(`diff-lint: error: ${error?.stack ?? error}\n`);
  process.exitCode = exitCodeWhenTheLinterItselfFails;
}
