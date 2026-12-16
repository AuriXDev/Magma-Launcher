'use strict';

const net = require('net');
const path = require('path');
const { randomUUID } = require('crypto');

const CLIENT_ID = '1561226858056523907';
const HANDSHAKE = 0, FRAME = 1, CLOSE = 2, PING = 3, PONG = 4;

function endpoint(index) {
  const name = 'discord-ipc-' + index;
  if (process.platform === 'win32') return '\\\\.\\pipe\\' + name;
  const env = process.env;
  return path.join(env.XDG_RUNTIME_DIR || env.TMPDIR || env.TMP || env.TEMP || '/tmp', name);
}

function packet(op, data) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
  const header = Buffer.alloc(8);
  header.writeUInt32LE(op, 0);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function activityPacket(activity) {
  return packet(FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: randomUUID() });
}

// Discord может запуститься позже лаунчера. Между подключениями храним только актуальный статус.
class DiscordIPC {
  constructor(connect = net.createConnection) {
    this.connect = connect;
    this.ready = false;
    this.activity = null;
  }

  update(activity) {
    this.activity = activity;
    if (!this.socket && !this.retry) this.open(0);
    if (this.ready) this.publish();
  }

  open(index) {
    const socket = this.socket = this.connect(endpoint(index));
    let input = Buffer.alloc(0);
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      const next = this.ready ? 0 : index + 1;
      this.ready = false;
      clearTimeout(this.pending);
      if (next > 0 && next < 10) return this.open(next);
      this.retry = setTimeout(() => {
        this.retry = null;
        this.open(0);
      }, next === 0 ? 3000 : 15000);
      this.retry.unref();
    });
    socket.once('connect', () => {
      if (this.socket === socket) socket.write(packet(HANDSHAKE, { v: 1, client_id: CLIENT_ID }));
    });
    socket.on('data', chunk => {
      if (this.socket !== socket) return;
      input = Buffer.concat([input, chunk]);
      // Одно чтение может содержать и часть сообщения, и несколько сообщений.
      while (input.length >= 8) {
        const op = input.readUInt32LE(0), size = input.readUInt32LE(4);
        if (size > 1024 * 1024 || op === CLOSE) return socket.destroy();
        if (input.length < size + 8) return;
        const body = input.subarray(8, size + 8);
        input = input.subarray(size + 8);
        if (op === PING) socket.write(packet(PONG, body));
        if (op !== FRAME) continue;
        let message;
        try { message = JSON.parse(body.toString('utf8')); } catch { return socket.destroy(); }
        if (message?.evt === 'READY' && !this.ready) {
          socket.setTimeout(0);
          this.ready = true;
          this.last = null;
          this.nextUpdate = 0;
          this.publish();
        } else if (message?.evt === 'ERROR') {
          console.warn('[Discord RPC]', message.data?.code, message.data?.message);
          if (!this.ready) return socket.destroy();
          this.last = null;
        }
      }
    });
  }

  publish() {
    clearTimeout(this.pending);
    const key = JSON.stringify(this.activity);
    if (key === this.last) return;
    const wait = this.nextUpdate - Date.now();
    if (wait > 0) {
      this.pending = setTimeout(() => this.publish(), wait);
      return;
    }
    this.socket.write(activityPacket(this.activity));
    this.last = key;
    this.nextUpdate = Date.now() + 4000;
  }

  stop() {
    clearTimeout(this.pending);
    clearTimeout(this.retry);
    this.retry = null;
    const socket = this.socket;
    this.socket = null;
    if (socket && this.ready && socket.writable) {
      socket.end(activityPacket(null));
      socket.unref();
    } else if (socket) socket.destroy();
    this.ready = false;
    this.activity = null;
  }
}

module.exports = DiscordIPC;
