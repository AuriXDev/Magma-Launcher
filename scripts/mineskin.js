'use strict';
const base = 'https://api.mineskin.org';
const id = /^[a-f0-9]{32}$/i;
const digest = /^[a-f0-9]{40,64}$/i;
const pages = new Map(), textures = new Map();

async function cached(map, key, read, limit) {
  const hit = map.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  if (map.size >= limit) map.delete(map.keys().next().value);
  const value = read();
  map.set(key, { value, expires: Date.now() + 300000 });
  try { return await value; }
  catch (err) { map.delete(key); throw err; }
}

async function request(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(14000), redirect: 'error',
    headers: { 'User-Agent': 'MagmaLauncher/' + require('../package.json').version + ' (+https://github.com/AuriXDev/Magma-Launcher)' } });
  if (!res.ok) throw new Error(res.status === 429 ? 'MineSkin ограничил запросы. Повторите позже.' : 'HTTP ' + res.status);
  return res;
}
async function page(after = '') {
  if (typeof after !== 'string' || (after && !id.test(after))) throw new Error('Некорректная страница');
  return cached(pages, after, async () => {
    const url = base + '/v2/skins' + (after ? '?after=' + after : '');
    const data = await (await request(url)).json();
    if (!Array.isArray(data.skins)) throw new Error('Не удалось загрузить список MineSkin');
    const skins = data.skins.filter(s => id.test(s.uuid) && (!s.visibility || s.visibility === 'public')).slice(0,32).map(s => ({
      uuid: s.uuid, hash: digest.test(s.texture) ? s.texture : '',
      name: String(s.name || s.shortId || s.uuid.slice(0,8)).slice(0,48), variant: s.variant === 'slim' ? 'slim' : 'auto'
    }));
    const next = new URL(data.links?.next || '/', base).searchParams.get('after');
    return { skins, after: id.test(next) && next !== after ? next : null };
  }, 24);
}

async function texture({ uuid, hash }) {
  if (!id.test(uuid)) throw new Error('Некорректный ID');
  return cached(textures, uuid, async () => {
    if (!digest.test(hash)) {
      const data = await (await request(base + '/v2/skins/' + uuid)).json();
      hash = data.skin?.texture?.url?.skin?.split('/').pop();
    }
    if (!digest.test(hash)) throw new Error('Текстура не найдена');
    const bytes = Buffer.from(await (await request('https://textures.minecraft.net/texture/' + hash)).arrayBuffer());
    if (bytes.length > 524288 || bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 ||
        bytes.readUInt32BE(16) !== 64 || ![32,64].includes(bytes.readUInt32BE(20))) throw new Error('Ошибка PNG');
    return 'data:image/png;base64,' + bytes.toString('base64');
  }, 128);
}
module.exports = { page, texture };
