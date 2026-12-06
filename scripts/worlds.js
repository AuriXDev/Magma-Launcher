const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const zip = require('./zip-extract');
const catalog = require('../assets/world-catalog.json');

function extractWorld(archive, target) {
  const entries = zip.listEntries(archive);
  if (entries.length > 50000 || entries.reduce((sum, e) => sum + e.usize, 0) > 1024 * 1024 * 1024) {
    throw new Error('Архив мира слишком большой');
  }
  const levels = entries.filter(e => /(^|\/)level\.dat$/.test(e.name) && !e.name.startsWith('__MACOSX/'));
  if (levels.length !== 1) throw new Error('В архиве должен быть один мир с level.dat');
  const prefix = levels[0].name.slice(0, -'level.dat'.length);
  const filenames = new Set();
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix) || entry.name.endsWith('/')) continue;
    const relative = entry.name.slice(prefix.length);
    if (!relative || /[\\:\x00-\x1f]/.test(relative) || relative.split('/').some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) {
      throw new Error('Недопустимый путь в архиве мира');
    }
    const out = path.resolve(target, relative);
    if (!out.startsWith(path.resolve(target) + path.sep) || filenames.has(out.toLowerCase())) {
      throw new Error('Недопустимый путь в архиве мира');
    }
    filenames.add(out.toLowerCase());
    const data = zip.readFile(archive, entry);
    if (data.length !== entry.usize) throw new Error('Повреждён архив мира');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, data);
  }
  if (!fs.statSync(path.join(target, 'level.dat')).size) throw new Error('Повреждён архив мира');
}

module.exports = function createWorlds({ downloadFile, httpsJson }) {
  const library = require('./world-library')({ httpsJson });
  async function detail(id) {
    return id.startsWith('cf-') ? library.detail(id) : catalog.find(w => w.id === id);
  }
  async function install({ id, gameVersion, root, progress = () => {} }) {
    const world = await detail(id);
    const release = world?.releases.find(r => r.mc === gameVersion);
    if (!release) throw new Error('Карта недоступна для выбранной версии');
    const saves = path.join(root, 'saves');
    fs.mkdirSync(saves, { recursive: true });
    const token = randomUUID();
    const stage = path.join(saves, '.mgl-world-' + token);
    const archive = path.join(saves, '.mgl-world-' + token + '.zip');
    const folder = world.id + '-' + (release.mc || 'original') + '-' + token.slice(0, 8);
    try {
      await downloadFile(release.url, archive, progress, { idleTimeout: 60000 });
      if (fs.statSync(archive).size > 256 * 1024 * 1024) throw new Error('Архив мира слишком большой');
      fs.mkdirSync(stage);
      try { extractWorld(fs.readFileSync(archive), stage); }
      catch (error) {
        if (/^(Архив мира|В архиве|Недопустимый путь|Повреждён архив)/.test(error.message)) throw error;
        throw new Error('Повреждён архив мира');
      }
      fs.renameSync(stage, path.join(saves, folder));
      return { folder, title: world.title };
    } finally {
      fs.rmSync(archive, { force: true });
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
  return { catalog, install, search: library.search, detail };
};
module.exports.extractWorld = extractWorld;
