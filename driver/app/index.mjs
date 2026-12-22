import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';

const isWindows = process.platform === 'win32';

export function timestamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
}

export function createRun(runsDir) {
  const runId = `run-${timestamp()}-${Math.random().toString(16).slice(2, 6)}`;
  const dir = join(runsDir, runId);
  mkdirSync(dir, { recursive: true });
  return { runId, dir };
}

export const instancePath = (dir) => join(dir, 'instance.json');

export function readInstance(dir) {
  return existsSync(instancePath(dir)) ? JSON.parse(readFileSync(instancePath(dir), 'utf8')) : undefined;
}

export function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const probe = net.createServer();
    probe.once('error', rejectPort);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

export function start({ dir, command, args, cwd, port, label, match, ...fields }) {
  const log = join(dir, 'server.log');
  const logFd = openSync(log, 'a');
  const child = spawn(command, args, { cwd, detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true });
  closeSync(logFd);
  child.unref();
  const instance = { ...fields, pid: child.pid, port, label, match, log, startedAt: new Date().toISOString() };
  writeFileSync(instancePath(dir), JSON.stringify(instance, null, 2));
  return instance;
}

function listeningPids(port) {
  if (isWindows) {
    const netstat = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).stdout;
    return netstat
      .split(/\r?\n/)
      .map((line) => /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/.exec(line))
      .filter((match) => match !== null && Number(match[1]) === port)
      .map((match) => Number(match[2]));
  }
  const lsof = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout;
  return lsof.split(/\s+/).filter(Boolean).map(Number);
}

function commandLineOf(pid) {
  if (isWindows) {
    const query = `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`;
    return spawnSync('powershell', ['-NoProfile', '-Command', query], { encoding: 'utf8' }).stdout.trim();
  }
  return spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function ownershipChecks(instance) {
  const owners = listeningPids(instance.port);
  return [
    { name: 'process-alive', ok: isAlive(instance.pid), detail: `pid ${instance.pid}` },
    {
      name: 'port-owned-by-this-run',
      ok: owners.length > 0 && owners.every((pid) => pid === instance.pid),
      detail: `port ${instance.port} listeners [${owners.join(', ')}], expected [${instance.pid}]`,
    },
    {
      name: `process-is-this-runs-${instance.label}`,
      ok: commandLineOf(instance.pid).includes(instance.match),
      detail: `command line of ${instance.pid} must reference ${instance.match}`,
    },
  ];
}

const sleep = (ms) => new Promise((wake) => setTimeout(wake, ms));

export async function waitUntilReady(instance, probe, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(instance.pid)) return false;
    if (listeningPids(instance.port).includes(instance.pid) && (await probe())) return true;
    await sleep(300);
  }
  return false;
}

export async function stop(dir) {
  const instance = readInstance(dir);
  if (instance === undefined) return { ok: false, wasRunning: false, gone: false, detail: `no instance record at ${instancePath(dir)}` };
  const { pid, port, label, match } = instance;
  const wasRunning = isAlive(pid);
  let killOutput;
  if (wasRunning) {
    if (!commandLineOf(pid).includes(match)) {
      return { ok: false, wasRunning, gone: false, detail: `pid ${pid} is alive but is not this run's ${label} (pid reused?); not killing it` };
    }
    if (isWindows) {
      killOutput = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' }).stdout.trim();
    } else {
      process.kill(-pid, 'SIGTERM');
    }
    const deadline = Date.now() + 10_000;
    while (isAlive(pid) && Date.now() < deadline) await sleep(200);
    if (isAlive(pid)) return { ok: false, wasRunning, gone: false, killOutput, detail: `pid ${pid} still alive after kill` };
  }
  // Windows lists a port against a process for a moment after it has died.
  const settledBy = Date.now() + 3_000;
  let holders = listeningPids(port);
  while (holders.length > 0 && !holders.some(isAlive) && Date.now() < settledBy) {
    await sleep(100);
    holders = listeningPids(port);
  }
  if (holders.length > 0) return { ok: false, wasRunning, gone: true, killOutput, detail: `port ${port} still held by ${holders.join(', ')}` };
  return { ok: true, wasRunning, gone: true, killOutput, detail: `pid ${pid} gone, port ${port} free` };
}
