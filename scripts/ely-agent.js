'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const file = 'authlib-injector-1.2.8.jar';
const url = 'https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.8/' + file;
const digest = '9c7f4343e6c82034958ffb48c14a2cb0c85928be7283103ce17da00c6d5a7b10';
const valid = buf => createHash('sha256').update(buf).digest('hex') === digest;
const pending = new Map();

async function install(dir, download) {
  const target = path.resolve(dir, 'libraries', file);
  try { if (valid(await fs.readFile(target))) return target; } catch {}
  const bytes = await download(url);
  if (!valid(bytes)) throw new Error('Проверка SHA-256 authlib-injector не пройдена');
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx' });
    await fs.rename(temp, target);
  } finally { await fs.rm(temp, { force: true }); }
  return target;
}

async function downloadAgent(link) {
  try {
    const res = await fetch(link, { signal: AbortSignal.timeout(45000) });
    if (!res.ok) throw new Error();
    return Buffer.from(await res.arrayBuffer());
  } catch { throw new Error('Не удалось загрузить authlib-injector с GitHub'); }
}

function ensureAgent(dir, download = downloadAgent) {
  if (!pending.has(dir)) pending.set(dir, install(dir, download).finally(() => pending.delete(dir)));
  return pending.get(dir);
}

module.exports = { ensureAgent, valid };
