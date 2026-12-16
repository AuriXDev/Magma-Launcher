'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zip = require('./zip-extract');
const maxBytes = 32 * 1024 * 1024;
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id) &&
  !id.endsWith('.') && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(id);

function safeName(name) {
  const parts = name.replace(/\\/g, '/').split('/');
  if (parts.some(s => !s || /[. ]$|[<>:"|?*\x00-\x1f]/.test(s) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s))) throw new Error('Недопустимое имя файла в плагине');
  return parts.join('/');
}

function readPackage(src) {
  // Keep the exact bytes reviewed by the user. Never run code during inspection.
  let total = 0;
  const files = new Map(), names = new Set();
  function add(name, size, read) {
    name = safeName(name);
    if (names.has(name.toLowerCase())) throw new Error('Повторяющееся имя файла');
    if (size > maxBytes - total || files.size >= 2048) throw new Error('Плагин превышает лимит 32 МБ или 2048 файлов');
    const bytes = read();
    if (bytes.length !== size) throw new Error('Файл изменился или повреждён');
    total += size;
    files.set(name, bytes);
    names.add(name.toLowerCase());
  }
  function walk(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      const stat = fs.lstatSync(target);
      if (stat.isDirectory()) walk(target, prefix + entry.name + '/');
      else if (stat.isFile() && stat.nlink === 1) add(prefix + entry.name, stat.size, () => fs.readFileSync(target));
      else throw new Error('Ссылки на файлы в плагинах запрещены');
    }
  }
  const st = fs.lstatSync(src);
  if (st.isDirectory()) walk(src, '');
  else if (st.isFile() && st.size <= maxBytes) {
    const buf = fs.readFileSync(src);
    for (const entry of zip.listEntries(buf)) {
      if (!entry.name.endsWith('/')) add(entry.name, entry.usize, () => zip.readFile(buf, entry, Math.max(1, entry.usize)));
    }
  } else throw new Error('Нужна папка или ZIP до 32 МБ');
  const main = files.has('plugin.json') ? 'plugin.json' : [...files.keys()].find(k => /^[^/]+\/plugin\.json$/.test(k));
  if (!main) throw new Error('Не найден plugin.json');
  const prefix = main.slice(0, -'plugin.json'.length);
  if (files.get(main).length > 524288) throw new Error('Слишком большой plugin.json');
  const manifest = JSON.parse(files.get(main).toString('utf8').replace(/^\uFEFF/, ''));
  if (!manifest || !validId(manifest.id)) throw new Error('Недопустимый id плагина');
  const hash = crypto.createHash('sha256');
  const links = new Set();
  const packaged = new Map();
  for (const name of [...files.keys()].sort()) {
    const buf = files.get(name);
    findLinks(buf.toString('utf8'), links);
    if (buf.includes(0)) findLinks(buf.toString('utf16le'), links);
    if (!name.startsWith(prefix)) continue;
    const rel = name.slice(prefix.length);
    hash.update(JSON.stringify([rel, buf.length])).update(buf);
    packaged.set(rel, buf);
  }
  const scripts = [];
  for (const key of ['main','renderer']) {
    const name = safeName(String(manifest[key] || key + '.js').replace(/^\.\//, ''));
    if (manifest[key] && !packaged.has(name)) throw new Error('Нет файла ' + name);
    if (!packaged.has(name) || scripts.includes(name)) continue;
    if (packaged.get(name).length > 512 * 1024) throw new Error('Скрипт больше 512 КБ');
    scripts.push(name);
  }
  return { id: manifest.id, manifest, digest: hash.digest('hex'), files: packaged,
    scripts: scripts.map(name => packaged.get(name).toString('utf8')), links: [...links] };
}

function findLinks(text, links = new Set()) {
  const normalized = text.replace(/\\\//g, '/').replace(/\\(?:u00|x)([a-f0-9]{2})/gi, (_, h) => String.fromCharCode(parseInt(h,16)))
    .replace(/%3A%2F%2F/ig, '://').replace(/['"]\s*\+\s*['"]/g, '');
  const pattern = /(?<![\w.-])(?:[a-z][a-z\d+.-]{0,20}:\/\/|(?:mailto|tel|magnet):(?=\S)|\/\/(?=[\w.-]+\.)|www\.|(?:[\w-]{1,63}\.){1,10}(?:com|net|org|io|gg|ru|dev|app|by|me|xyz|info|online|site|su|biz|cloud|tech|link|shop|top|gg|live|pro|рф)\b|(?:\d{1,3}\.){3}\d{1,3}\b)[^\s"'<>()[\]{}\x00-\x1F]*/giu;
  for (const match of normalized.matchAll(pattern)) {
    links.add(match[0].replace(/[;,.]+$/, ''));
    if (links.size > 500 || match[0].length > 4096) throw new Error('Слишком много ссылок или слишком длинный адрес');
  }
  return links;
}
module.exports = { readPackage, validId, findLinks };
