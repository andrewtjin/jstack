import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import xterm from '@xterm/headless';
import pty from 'node-pty';
import { encodeKey } from './keys.mjs';
import { paths } from './session.mjs';

const { stateDir, name, command, cols, rows, cwd } = JSON.parse(process.argv[2]);
const { state, socket } = paths(stateDir, name);
const term = new xterm.Terminal({ cols, rows, allowProposedApi: true });
const waiters = new Set();
let child;
let exitCode = null;

const fail = (message) => process.send({ error: message }, () => process.exit(2));

const ptySpawnThrowsForAMissingProgram = process.platform === 'win32';

const isExecutableFile = (file) => {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

const canExecute = (program) =>
  (program.includes('/') ? [''] : (process.env.PATH ?? '').split(path.delimiter))
    .some((directory) => isExecutableFile(path.resolve(cwd, directory, program)));

const exitCodeAShellReportsForSignal = (signal) => 128 + signal;

const msToWaitForKilledProcessesToBeReaped = 5000;

const processGroupExists = (groupId) => {
  try {
    process.kill(-groupId, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
};

const killProcessGroupAndWaitUntilItIsGone = async (groupId) => {
  process.kill(-groupId, 'SIGKILL');
  const deadline = Date.now() + msToWaitForKilledProcessesToBeReaped;
  while (processGroupExists(groupId) && Date.now() < deadline) await sleep(10);
};

const killTree = async (pid) => {
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else await killProcessGroupAndWaitUntilItIsGone(pid);
};

const snapshot = () => {
  const buffer = term.buffer.active;
  const lines = [];
  for (let y = 0; y < term.rows; y++) lines.push(buffer.getLine(buffer.viewportY + y).translateToString(true));
  return {
    lines,
    cursor: { x: buffer.cursorX, y: buffer.cursorY },
    size: { cols: term.cols, rows: term.rows },
    pid: child.pid,
    exited: exitCode !== null,
    exitCode,
  };
};

const settle = () => {
  if (!waiters.size) return;
  const text = snapshot().lines.join('\n');
  for (const waiter of waiters) if (text.includes(waiter.text)) waiter.finish(true);
};

const flushed = () => new Promise((resolve) => term.write('', resolve));

const handlers = {
  screen: async () => (await flushed(), snapshot()),
  send: async ({ parts }) => {
    if (exitCode !== null) return { error: `the program in "${name}" has exited with code ${exitCode}` };
    child.write(parts.map((p) => p.text ?? encodeKey(p.key, term.modes.applicationCursorKeysMode)).join(''));
    return {};
  },
  wait: async ({ text, timeout }) => {
    await flushed();
    return new Promise((resolve) => {
      const waiter = {
        text,
        finish: (found) => {
          clearTimeout(timer);
          waiters.delete(waiter);
          resolve({ found, ...snapshot() });
        },
      };
      const timer = setTimeout(() => waiter.finish(false), timeout);
      waiters.add(waiter);
      settle();
    });
  },
  stop: async () => {
    if (exitCode === null) await killTree(child.pid);
    fs.rmSync(state, { force: true });
    return {};
  },
};

const server = net.createServer((conn) => {
  let buffer = '';
  conn.setEncoding('utf8');
  conn.on('error', () => {});
  conn.on('data', async (chunk) => {
    buffer += chunk;
    if (!buffer.includes('\n')) return;
    const message = JSON.parse(buffer);
    const reply = await handlers[message.op](message).catch((e) => ({ error: e.message }));
    conn.end(JSON.stringify(reply), () => message.op === 'stop' && !reply.error && process.exit(0));
  });
});

server.on('error', (e) => fail(`cannot open session "${name}": ${e.message}`));
if (process.platform !== 'win32') fs.rmSync(socket, { force: true });
server.listen(socket, () => {
  try {
    if (!ptySpawnThrowsForAMissingProgram && !canExecute(command[0])) throw new Error('no such executable file');
    child = pty.spawn(command[0], command.slice(1), { name: 'xterm-256color', cols, rows, cwd, env: process.env });
  } catch (e) {
    return fail(`cannot start ${command[0]}: ${e.message}`);
  }
  child.onData((data) => term.write(data, settle));
  child.onExit((e) => (exitCode = e.signal ? exitCodeAShellReportsForSignal(e.signal) : e.exitCode));
  term.onData((data) => exitCode === null && child.write(data));
  fs.writeFileSync(state, JSON.stringify({ name, pid: child.pid, hostPid: process.pid, command }));
  process.send({ pid: child.pid }, () => process.disconnect());
});
