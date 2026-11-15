#!/usr/bin/env node
const exitCodeWhenTheLinterItselfFails = 2;

try {
  const { run } = await import('../src/cli.mjs');
  process.exitCode = run(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`diff-lint: error: ${error?.stack ?? error}\n`);
  process.exitCode = exitCodeWhenTheLinterItselfFails;
}
