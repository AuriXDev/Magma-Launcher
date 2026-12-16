'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const DiscordPresence = require('../scripts/discord-presence');
const DiscordIPC = require('../scripts/discord-ipc');
const i18n = require('../scripts/i18n');

function setup() {
  i18n.use('ru');
  const rpc = {
    update(activity) { this.current = activity; },
    stop() { this.current = null; }
  };
  const presence = new DiscordPresence(address => address === 'play.test' ? 'Город' : '', rpc);
  presence.enable(true);
  return { presence, rpc };
}

test('menu, catalog, local content, install and settings changes', () => {
  const { presence: p, rpc } = setup();
  assert.equal(rpc.current.details, 'Главное меню');
  assert.equal(rpc.current.assets.large_image, 'logo');
  p.navigate('browse', 'shader');
  assert.equal(rpc.current.details, 'Просматривает контент на Modrinth');
  assert.equal(rpc.current.state, 'Шейдеры');
  const finish = p.installing('1.21.1', 'neoforge');
  p.navigate('mycontent', 'resourcepack');
  assert.equal(rpc.current.state, '1.21.1 (NeoForge)');
  finish();
  assert.equal(rpc.current.details, 'Просматривает свой контент');
  assert.equal(rpc.current.state, 'Текстуры');
  p.enable(false);
  p.navigate('news');
  assert.equal(rpc.current, null);
  i18n.use('en');
  p.enable(true);
  assert.equal(rpc.current.details, 'Reading the news');
});

test('newest game takes precedence and previous game keeps its timestamp', () => {
  const { presence: p, rpc } = setup();
  p.start('a', { mc: '1.20.1', loader: 'vanilla', startedAt: 12345000 });
  assert.equal(rpc.current.details, 'Играет в 1.20.1');
  p.start('b', { mc: '1.21.1', loader: 'fabric', name: 'Моя сборка', startedAt: 23456000 });
  p.navigate('library');
  assert.equal(rpc.current.details, 'Играет в Моя сборка');
  assert.equal(rpc.current.state, '1.21.1 (Fabric)');
  assert.equal(rpc.current.timestamps.start, 23456);
  p.exit('b');
  assert.equal(rpc.current.timestamps.start, 12345);
  p.exit('a');
  assert.equal(rpc.current.details, 'Просматривает библиотеку');
});

test('Quick Play, connection from Minecraft, chat filtering, disconnect and local worlds', () => {
  const { presence: p, rpc } = setup();
  p.start('a', { mc: '1.20.1', loader: 'forge', quickPlay: { type: 'multiplayer', name: 'Север', value: 'localhost:25565' } });
  assert.equal(rpc.current.details, 'Играет на Север');
  assert.equal(rpc.current.state, '1.20.1 (Forge)');
  const line = text => p.log('a', '[10:01:02] [Render thread/INFO]: ' + text);
  line('Connecting to localhost, 25565');
  line('[CHAT] Connecting to fake.test, 25565');
  assert.equal(rpc.current.details, 'Играет на Север');
  line('Connecting to play.test, 25565');
  assert.equal(rpc.current.details, 'Играет на Город');
  line('Connecting to mc.example.org, 25566');
  assert.equal(rpc.current.details, 'Играет на mc.example.org');
  line('Connecting to 192.168.10.1, 25565');
  assert.equal(rpc.current.details, 'Играет на сервере');
  line('Disconnected from server');
  assert.equal(rpc.current.details, 'Играет в 1.20.1 (Forge)');
  line('Starting integrated minecraft server version 1.20.1');
  assert.equal(rpc.current.state, 'Одиночная игра');
});

function frame(op, data) {
  const json = Buffer.from(JSON.stringify(data));
  const out = Buffer.alloc(8 + json.length);
  out.writeUInt32LE(op);
  out.writeUInt32LE(json.length, 4);
  json.copy(out, 8);
  return out;
}

class Socket extends EventEmitter {
  writes = [];
  writable = true;
  setTimeout() {}
  unref() {}
  write(buf) {
    assert.equal(buf.readUInt32LE(4), buf.length - 8);
    this.writes.push({ op: buf.readUInt32LE(), data: JSON.parse(buf.subarray(8).toString()) });
  }
  end(buf) { this.write(buf); this.destroy(); }
  destroy() { this.emit('close'); }
}

test('Discord IPC scans pipes, handles split frames, replies to ping and clears on stop', () => {
  let socket;
  const endpoints = [];
  const rpc = new DiscordIPC(endpoint => { endpoints.push(endpoint); return socket = new Socket(); });
  rpc.update({ details: 'Главное меню' });
  socket.emit('error', new Error('not running'));
  assert.match(endpoints[1], /discord-ipc-1$/);
  socket.emit('connect');
  assert.deepEqual(socket.writes[0], { op: 0, data: { v: 1, client_id: '1561226858056523907' } });
  const ready = frame(1, { evt: 'READY' });
  socket.emit('data', ready.subarray(0, 9));
  rpc.update({ details: 'Читает новости' });
  assert.equal(socket.writes.length, 1);
  socket.emit('data', Buffer.concat([ready.subarray(9), frame(3, { time: 92 })]));
  assert.equal(socket.writes[1].data.cmd, 'SET_ACTIVITY');
  assert.equal(socket.writes[1].data.args.activity.details, 'Читает новости');
  assert.deepEqual(socket.writes[2], { op: 4, data: { time: 92 } });
  rpc.update({ details: 'Читает новости' });
  rpc.update({ details: 'Выбирает скин' });
  assert.equal(socket.writes.length, 3);
  rpc.stop();
  assert.equal(socket.writes[3].data.args.activity, null);
  assert.equal(rpc.retry, null);
});
