#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { keyNames } from '../src/keys.mjs';
import * as session from '../src/session.mjs';

const cli = 'node bin/term.mjs';

const help = `Drive an interactive terminal program: start it, type into it, read its screen.

Usage:
  ${cli} start <name> [--cols 120] [--rows 40] [--cwd <dir>] -- <command> [args...]
  ${cli} send <name> [--text <string>] [--key <KeyName>]... [--enter]
  ${cli} wait <name> --text <substring> [--timeout <ms>]
  ${cli} screen <name> [--json]
  ${cli} stop <name>
  ${cli} list
  ${cli} --help

start   Runs the command under a pseudo-terminal in a background session host.
send    Types text and keys in the order given. --enter is the same as --key Enter.
        Keys: ${keyNames.join(', ')}
wait    Blocks until the screen contains the substring (default timeout 10000 ms).
        On timeout exits 1 and prints the screen it last saw.
screen  Prints the visible screen, trailing spaces trimmed. --json adds the cursor,
        size, program pid, and whether and how the program exited.
stop    Kills the program's process tree by pid and removes the session.
list    Prints each session as: name, pid, state.

Every command accepts --state-dir <dir>. Default: $TERM_DRIVER_STATE_DIR, else <os temp>/term-driver.
On Windows give the program's extension, for example node.exe or cmd.exe.

Exit codes: 0 success, 1 wait timed out, 2 usage or internal error.`;

const usage = (message) => {
  throw new Error(`${message}\nRun "${cli} --help" for usage.`);
};

const count = (value, fallback, flag) => {
  const n = Number(value ?? fallback);
  return Number.isInteger(n) && n > 0 ? n : usage(`${flag} must be a positive integer`);
};

const main = async () => {
  const argv = process.argv.slice(2);
  const split = argv.indexOf('--');
  const command = split < 0 ? [] : argv.slice(split + 1);
  const { values, positionals, tokens } = parseArgs({
    args: split < 0 ? argv : argv.slice(0, split),
    allowPositionals: true,
    tokens: true,
    options: {
      'state-dir': { type: 'string' },
      cols: { type: 'string' },
      rows: { type: 'string' },
      cwd: { type: 'string' },
      text: { type: 'string', multiple: true },
      key: { type: 'string', multiple: true },
      enter: { type: 'boolean', multiple: true },
      timeout: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(help);

  const stateDir = path.resolve(values['state-dir'] ?? session.defaultStateDir());
  const [op, name] = positionals;
  if (!op) usage('Missing command.');

  if (op === 'list') {
    for (const n of session.names(stateDir)) {
      const s = await session.request(stateDir, n, { op: 'screen' }).catch(() => null);
      console.log(s ? `${n}\t${s.pid}\t${s.exited ? `exited ${s.exitCode}` : 'running'}` : `${n}\t-\tunreachable`);
    }
    return;
  }

  if (!['start', 'send', 'wait', 'screen', 'stop'].includes(op)) usage(`Unknown command "${op}".`);
  if (!name) usage(`Missing session name for ${op}.`);
  if (!/^[\w.-]+$/.test(name)) usage('Session names may use only letters, digits, ".", "_" and "-".');

  if (op === 'start') {
    if (!command.length) usage('Missing the program to run after "--".');
    if (session.exists(stateDir, name)) throw new Error(`Session "${name}" already exists. Run "${cli} stop ${name}" first.`);
    const pid = await session.start(stateDir, name, {
      command,
      cols: count(values.cols, 120, '--cols'),
      rows: count(values.rows, 40, '--rows'),
      cwd: path.resolve(values.cwd ?? '.'),
    });
    return console.log(`started ${name} pid ${pid}`);
  }

  const parts = tokens
    .filter((t) => t.kind === 'option' && ['text', 'key', 'enter'].includes(t.name))
    .map((t) => (t.name === 'text' ? { text: t.value } : { key: t.name === 'enter' ? 'Enter' : t.value }));
  const unknownKey = parts.find((p) => p.key && !keyNames.includes(p.key));
  if (unknownKey) usage(`Unknown key "${unknownKey.key}". Keys: ${keyNames.join(', ')}.`);
  if (op === 'send' && !parts.length) usage('send needs --text, --key or --enter.');
  if (op === 'wait' && values.text?.length !== 1) usage('wait needs exactly one --text.');
  const timeout = count(values.timeout, 10000, '--timeout');

  if (!session.exists(stateDir, name)) {
    throw new Error(`No session named "${name}". Run "${cli} list" to see sessions, or "${cli} start ${name} -- <command>" to create it.`);
  }

  if (op === 'send') return session.request(stateDir, name, { op, parts });

  if (op === 'wait') {
    const s = await session.request(stateDir, name, { op, text: values.text[0], timeout });
    if (s.found) return;
    console.log(s.lines.join('\n'));
    console.error(`Timed out after ${timeout} ms waiting for ${JSON.stringify(values.text[0])}.`);
    process.exitCode = 1;
    return;
  }

  if (op === 'screen') {
    const s = await session.request(stateDir, name, { op });
    return console.log(values.json ? JSON.stringify(s) : s.lines.join('\n'));
  }

  try {
    await session.request(stateDir, name, { op });
  } catch (e) {
    if (!['ENOENT', 'ECONNREFUSED'].includes(e.code)) throw e;
    fs.rmSync(session.paths(stateDir, name).state, { force: true });
    return console.log(`removed ${name}; its session host was no longer running`);
  }
  console.log(`stopped ${name}`);
};

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 2;
});
