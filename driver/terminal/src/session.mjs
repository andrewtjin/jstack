import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const hostScript = path.join(import.meta.dirname, 'host.mjs');

export const defaultStateDir = () => process.env.TERM_DRIVER_STATE_DIR || path.join(os.tmpdir(), 'term-driver');

export const paths = (stateDir, name) => {
  const tag = crypto.createHash('sha256').update(stateDir).digest('hex').slice(0, 12);
  return {
    state: path.join(stateDir, `${name}.json`),
    socket: process.platform === 'win32' ? `\\\\.\\pipe\\term-driver-${tag}-${name}` : path.join(stateDir, `${name}.sock`),
  };
};

export const exists = (stateDir, name) => fs.existsSync(paths(stateDir, name).state);

export const names = (stateDir) =>
  fs.existsSync(stateDir) ? fs.readdirSync(stateDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [];

export const start = (stateDir, name, options) =>
  new Promise((resolve, reject) => {
    fs.mkdirSync(stateDir, { recursive: true });
    const host = spawn(process.execPath, [hostScript, JSON.stringify({ stateDir, name, ...options })], {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    });
    host.once('error', reject);
    host.once('exit', (code) => reject(new Error(`session host exited with code ${code} before it was ready`)));
    host.once('message', (reply) => {
      host.disconnect();
      host.unref();
      reply.error ? reject(new Error(reply.error)) : resolve(reply.pid);
    });
  });

export const request = async (stateDir, name, message) => {
  const raw = await new Promise((resolve, reject) => {
    let reply = '';
    const socket = net.connect(paths(stateDir, name).socket, () => socket.write(`${JSON.stringify(message)}\n`));
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => (reply += chunk));
    socket.on('error', reject);
    socket.on('end', () => resolve(reply));
  });
  const reply = JSON.parse(raw);
  if (reply.error) throw new Error(reply.error);
  return reply;
};
