import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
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

const killTree = (pid) => {
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else process.kill(-pid, 'SIGKILL');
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
    if (exitCode === null) killTree(child.pid);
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
    child = pty.spawn(command[0], command.slice(1), { name: 'xterm-256color', cols, rows, cwd, env: process.env });
  } catch (e) {
    return fail(`cannot start ${command[0]}: ${e.message}`);
  }
  child.onData((data) => term.write(data, settle));
  child.onExit((e) => (exitCode = e.exitCode));
  term.onData((data) => exitCode === null && child.write(data));
  fs.writeFileSync(state, JSON.stringify({ name, pid: child.pid, hostPid: process.pid, command }));
  process.send({ pid: child.pid }, () => process.disconnect());
});
