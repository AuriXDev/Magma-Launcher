'use strict';
const { readPackage, validId } = require('./plugin-package');
const fs = require('fs');
const path = require('path');

const LOG_MAX = 1024 * 1024;
const ERR_WINDOW_MS = 60000, ERR_LIMIT = 3, SESSION_DISABLE_LIMIT = 3;
const READY_GRACE_MS = 15000;

class PluginHost {
  constructor({ settings, sendRenderer, launcherVersion }) {
    this.settings = settings;
    this.sendRenderer = sendRenderer;
    this.launcherVersion = launcherVersion;
    this.root = path.join(settings.dir, 'plugins');
    this.logsDir = path.join(settings.dir, 'plugin-logs');
    this.lockFile = path.join(settings.dir, 'plugins.lock');
    this.loaded = new Map();
    this.errors = new Map();      // id → [ts]
    this.lastError = new Map();   // id → текст последней ошибки (для UI)
    this.sessionDisabled = 0;
    this.rendererActive = [];
    try { fs.mkdirSync(this.root, { recursive: true }); fs.mkdirSync(this.logsDir, { recursive: true }); } catch (e) {}
  }

  systemEnabled() { return this.settings.get('pluginsEnabled') !== false; }
  states() { return { ...(this.settings.get('plugins') || {}) }; }
  setState(id, patch) {
    const all = this.states();
    all[id] = { ...(all[id] || {}), ...patch };
    this.settings.update({ plugins: all });
    this.settings.save();
  }
  isEnabled(id) { const s = this.states()[id]; return !!(s && s.isolated); }

  log(id, level, ...args) {
    const text = args.map(a => a instanceof Error ? (a.stack || a.message) : typeof a === 'string' ? a : safeJson(a)).join(' ');
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] [${id || 'host'}] ${text}\n`;
    (level === 'error' ? console.error : console.log)('[plugins]', line.trim());
    this.appendLog('plugins.log', line);
    if (id) this.appendLog(`${id}.log`, line);
    if (level === 'error' || level === 'warn') this.sendRenderer('plugins:logLine', { id, level, text });
  }
  appendLog(name, line) {
    try {
      const file = path.join(this.logsDir, name);
      try { if (fs.statSync(file).size > LOG_MAX) fs.renameSync(file, file + '.old'); } catch (e) {}
      fs.appendFileSync(file, line);
    } catch (e) {}
  }
  writeCrash(kind, info) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(this.logsDir, `crash-${kind}-${ts}.log`);
    const body = [
      `Magma Launcher ${this.launcherVersion} · Electron ${process.versions.electron} · ${process.platform} ${process.arch}`,
      `Время: ${new Date().toString()}`,
      `Тип: ${kind}`,
      '',
      typeof info === 'string' ? info : safeJson(info, 2),
      '',
      '--- Активные плагины ---',
      ...Array.from(this.loaded.values()).map(p => `${p.manifest.id} ${p.manifest.version || ''} (${p.dir})`),
      '--- renderer: ' + this.rendererActive.join(', '),
      '',
      '--- Хвост plugins.log ---',
      this.tail('plugins.log', 80)
    ].join('\n');
    try { fs.writeFileSync(file, body); } catch (e) {}
    return file;
  }
  tail(name, lines = 200) {
    try { return fs.readFileSync(path.join(this.logsDir, name), 'utf8').split('\n').slice(-lines).join('\n'); }
    catch (e) { return ''; }
  }

  scan() {
    let dirs = [];
    try { dirs = fs.readdirSync(this.root, { withFileTypes: true }).filter(d => d.isDirectory() && !/^[._]/.test(d.name)); }
    catch (e) { return []; }
    const seen = new Set();
    return dirs.map(d => {
      const dir = path.join(this.root, d.name);
      const out = { folder: d.name, dir, manifest: null, error: null };
      try {
        const file = path.join(dir, 'plugin.json');
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 524288) throw new Error('некорректный файл');
        const m = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        if (!validId(m.id)) throw new Error('недопустимый id');
        for (const key of ['name','description','version','author','minLauncher']) {
          if (m[key] != null && typeof m[key] !== 'string') throw new Error('неверное поле ' + key);
        }
        if (seen.has(m.id)) throw new Error('дубликат id «' + m.id + '»');
        seen.add(m.id);
        m.name = m.name || m.id;
        m.version = String(m.version || '0.0.0');
        if (!m.main && fs.existsSync(path.join(dir, 'main.js'))) m.main = 'main.js';
        if (!m.renderer && fs.existsSync(path.join(dir, 'renderer.js'))) m.renderer = 'renderer.js';
        if (!m.style && fs.existsSync(path.join(dir, 'style.css'))) m.style = 'style.css';
        for (const k of ['main', 'renderer', 'style', 'icon']) {
          if (m[k] && !insideDir(dir, path.join(dir, m[k]))) throw new Error(`поле ${k} указывает за пределы папки плагина`);
        }
        out.manifest = m;
      } catch (e) { out.error = e.code === 'ENOENT' ? 'нет plugin.json' : 'plugin.json: ' + e.message; }
      return out;
    });
  }
  find(id) { return this.scan().find(p => p.manifest && p.manifest.id === id); }

  describe() {
    const states = this.states();
    const plugins = this.scan().map(p => {
      const m = p.manifest || {};
      const id = m.id || p.folder;
      const st = states[id] || {};
      return {
        id, folder: p.folder, dir: p.dir, invalid: !!p.error, error: p.error || this.lastError.get(id) || null,
        name: m.name || p.folder, version: m.version || '', author: m.author || '', description: m.description || '',
        hasMain: !!m.main, hasRenderer: !!m.renderer, cards: this.loaded.get(id)?.sandbox.cards || [],
        enabled: !!st.isolated, disabledReason: st.disabledReason || null, disabledAt: st.disabledAt || null,
        mainActive: this.loaded.has(id),
        minLauncher: m.minLauncher || null,
        incompatible: m.minLauncher ? cmpVer(this.launcherVersion, m.minLauncher) < 0 : false
      };
    });
    return {
      enabled: this.systemEnabled(),
      autoDisabled: this.settings.get('pluginsAutoDisabled') || null,
      root: this.root, logsDir: this.logsDir, launcherVersion: this.launcherVersion,
      plugins
    };
  }

  boot() {
    this.installCrashHandlers();
    if (fs.existsSync(this.lockFile) && this.systemEnabled()) {
      let info = '';
      try { info = fs.readFileSync(this.lockFile, 'utf8'); } catch (e) {}
      try { fs.unlinkSync(this.lockFile); } catch (e) {}
      this.autoDisableSystem('Прошлый запуск лаунчера аварийно завершился или завис во время загрузки плагинов', { lock: info });
      return;
    }
    if (!this.systemEnabled()) return;
    this.loadAll();
  }
  loadAll() {
    const list = this.scan().filter(p => p.manifest && this.isEnabled(p.manifest.id));
    if (list.length) this.writeLock('main');
    for (const p of list) this.loadMain(p);

  }
  writeLock(stage) {
    try { fs.writeFileSync(this.lockFile, JSON.stringify({ ts: Date.now(), stage, pid: process.pid })); } catch (e) {}
  }
  clearLock() { try { fs.unlinkSync(this.lockFile); } catch (e) {} }
  rendererReady(ids) {
    this.rendererActive = Array.isArray(ids) ? ids : [];
    clearTimeout(this._readyTimer);
    if (this.rendererActive.length || this.loaded.size) this.writeLock('renderer');
    this._readyTimer = setTimeout(() => this.clearLock(), READY_GRACE_MS);
  }

  loadMain(p) {
    const m = p.manifest;
    if (!m || this.loaded.has(m.id) || (m.minLauncher && cmpVer(this.launcherVersion, m.minLauncher) < 0)) return;
    try {
      const pkg = readPackage(p.dir);
      if (pkg.id !== m.id) throw new Error('Проверьте id в plugin.json');
      if (pkg.links.length && this.states()[m.id]?.digest !== pkg.digest)
        throw new Error('Обнаружены ссылки. Установите плагин через «Из папки» для проверки.');
      const sandbox = require('./plugin-sandbox').createSandbox(pkg.scripts);
      this.loaded.set(m.id, { manifest: m, dir: p.dir, sandbox });
    } catch (err) { this.fail(m.id, err, 'sandbox', true); }
  }
  click(id, index) {
    const rec = this.loaded.get(id);
    if (!rec) throw new Error('Плагин выключен');
    try { rec.sandbox.click(index); }
    catch (err) { this.fail(id, err, 'sandbox', true); }
  }
  unloadMain(id) {
    const rec = this.loaded.get(id);
    if (!rec) return;
    this.loaded.delete(id);
    rec.sandbox.dispose();
  }
  unloadAll() { for (const id of this.loaded.keys()) this.unloadMain(id); }

  fail(id, err, phase, fatal) {
    const msg = (err && (err.stack || err.message)) || String(err);
    this.log(id, 'error', `[${phase}]`, msg);
    this.lastError.set(id, `${phase}: ${(err && err.message) || String(err)}`);
    const now = Date.now();
    const arr = (this.errors.get(id) || []).filter(t => now - t < ERR_WINDOW_MS);
    arr.push(now); this.errors.set(id, arr);
    if (fatal || arr.length >= ERR_LIMIT) {
      const reason = fatal ? `Сбой (${phase}): ${(err && err.message) || err}` : `${arr.length} ошибки за минуту (последняя - ${phase})`;
      const log = this.writeCrash('plugin-' + id, { plugin: id, phase, error: msg });
      this.disablePlugin(id, reason, log);
    }
  }
  disablePlugin(id, reason, logFile) {
    if (!this.isEnabled(id) && !this.loaded.has(id)) return;
    this.unloadMain(id);
    this.setState(id, { enabled: false, isolated: false, disabledReason: reason, disabledAt: Date.now(), crashLog: logFile || null });
    this.log(id, 'warn', 'плагин отключён автоматически: ' + reason);
    this.sendRenderer('plugins:crashed', { id, reason, log: logFile || null });
    this.sessionDisabled++;
    if (this.sessionDisabled >= SESSION_DISABLE_LIMIT && this.systemEnabled()) {
      this.autoDisableSystem(`За сессию автоматически отключено ${this.sessionDisabled} плагина`, {});
    }
  }
  autoDisableSystem(reason, info) {
    const log = this.writeCrash('system', { reason, ...info });
    this.log(null, 'error', 'плагин-система отключена: ' + reason);
    this.unloadAll();
    this.clearLock();
    this.settings.update({ pluginsEnabled: false, pluginsAutoDisabled: { reason, ts: Date.now(), log } });
    this.settings.save();
    this.sendRenderer('plugins:systemDisabled', { reason, log });
  }

  blame(err) {
    const stack = String((err && err.stack) || '');
    const norm = stack.replace(/\\/g, '/').toLowerCase();
    for (const p of this.scan()) {
      if (!p.manifest) continue;
      const d = p.dir.replace(/\\/g, '/').toLowerCase() + '/';
      if (norm.includes(d)) return p.manifest.id;
    }
    return null;
  }
  installCrashHandlers() {
    if (this._handlers) return;
    this._handlers = true;
    const onErr = (kind) => (err) => {
      const id = this.blame(err);
      if (id) { this.fail(id, err, 'main:' + kind, true); return; }
      console.error('[MGL2] ' + kind, err);
      this.appendLog('launcher-errors.log', `[${new Date().toISOString()}] ${kind}: ${(err && err.stack) || err}\n`);
    };
    process.on('uncaughtException', onErr('uncaughtException'));
    process.on('unhandledRejection', onErr('unhandledRejection'));
  }
  onRendererGone(details) {
    if (!details || details.reason === 'clean-exit') return false;
    if (!this.systemEnabled() || !this.rendererActive.length) return false;
    this.rendererActive = [];
    this.autoDisableSystem(`Окно лаунчера аварийно завершилось (${details.reason}, код ${details.exitCode})`, { details });
    return true;
  }
  onRendererUnresponsive() {
    if (!this.systemEnabled() || !this.rendererActive.length) return false;
    this.rendererActive = [];
    this.autoDisableSystem('Окно лаунчера перестало отвечать (возможно, бесконечный цикл в плагине)', {});
    return true;
  }

  setSystem(on) {
    if (on) {
      this.settings.update({ pluginsEnabled: true, pluginsAutoDisabled: null });
      this.settings.save();
      this.sessionDisabled = 0;
      this.loadAll();
    } else {
      this.unloadAll();
      this.clearLock();
      this.settings.update({ pluginsEnabled: false });
      this.settings.save();
    }
  }
  setEnabled(id, on) {
    const p = this.find(id);
    if (!p) throw new Error('плагин не найден: ' + id);
    this.errors.delete(id); this.lastError.delete(id);
    this.setState(id, { enabled: false, isolated: !!on, disabledReason: null, disabledAt: null });
    if (on && this.systemEnabled()) this.loadMain(p);
    if (!on) this.unloadMain(id);
  }
  reload(id) {
    const ids = id ? [id] : Array.from(this.loaded.keys());
    for (const x of ids) {
      this.unloadMain(x);
      const p = this.find(x);
      if (p && this.systemEnabled() && this.isEnabled(x)) this.loadMain(p);
    }
  }
  remove(id) {
    const p = this.find(id) || this.scan().find(x => x.folder === id);
    if (!p) throw new Error('плагин не найден');
    if (!insideDir(this.root, p.dir) || path.resolve(p.dir) === path.resolve(this.root)) throw new Error('небезопасный путь');
    this.unloadMain(id);
    fs.rmSync(p.dir, { recursive: true, force: true });
    const all = this.states(); delete all[id];
    this.settings.update({ plugins: all }); this.settings.save();
  }
  review(src) {
    const pkg = readPackage(src);
    this.pending = { pkg, ticket: require('node:crypto').randomUUID() };
    clearTimeout(this.expiry);
    this.expiry = setTimeout(() => this.cancel(), 300000);
    this.expiry.unref();
    return { id: pkg.id, ticket: this.pending.ticket, links: pkg.links,
      replace: fs.existsSync(path.join(this.root, pkg.id)) };
  }
  cancel(ticket) {
    if (!ticket || ticket === this.pending?.ticket) {
      this.pending = null;
      clearTimeout(this.expiry);
    }
  }
  install(ticket) {
    if (!ticket || ticket !== this.pending?.ticket) throw new Error('Выберите файл плагина заново');
    const { pkg } = this.pending;
    this.cancel();
    const { id, files, digest } = pkg;
    const dest = path.join(this.root, id);
    const existing = this.find(id);
    if (existing && path.resolve(existing.dir) !== path.resolve(dest))
      throw new Error('Плагин с этим ID уже установлен в другой папке');
    const temp = fs.mkdtempSync(path.join(this.root, '_install-'));
    const previous = temp + '-old';
    try {
      for (const [name, buf] of files) {
        const out = path.join(temp, name);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, buf, { flag: 'wx' });
      }
      if (readPackage(temp).digest !== digest) throw new Error('Содержимое плагина изменилось');
      this.unloadMain(id);
      if (fs.existsSync(dest)) {
        if (!existing || !fs.lstatSync(dest).isDirectory()) throw new Error('Папка назначения занята');
        fs.renameSync(dest, previous);
      }
      try { fs.renameSync(temp, dest); }
      catch (err) {
        if (fs.existsSync(previous)) fs.renameSync(previous, dest);
        throw err;
      }
      if (fs.existsSync(previous)) fs.rmSync(previous, { recursive: true });
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
    this.setState(id, { digest, enabled: false, isolated: false });
    this.setEnabled(id, true);
    return id;
  }
  createTemplate(name) {
    const base = String(name || 'my-plugin').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-plugin';
    if (!validId(base)) throw new Error('Недопустимое имя плагина');
    let id = base, n = 2;
    while (fs.existsSync(path.join(this.root, id))) id = `${base}-${n++}`;
    const dir = path.join(this.root, id);
    fs.mkdirSync(dir, { recursive: true });
    const T = require('./plugin-template');
    for (const [f, text] of Object.entries(T.files(id, name || id))) fs.writeFileSync(path.join(dir, f), text);
    this.setState(id, { enabled: false, isolated: true, disabledReason: null });
    if (this.systemEnabled()) this.loadMain(this.find(id));
    return id;
  }
}

function safeJson(v, sp) { try { return JSON.stringify(v, null, sp); } catch (e) { return String(v); } }
function readJson(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return def; } }
function insideDir(dir, p) { const r = path.relative(path.resolve(dir), path.resolve(p)); return !r.startsWith('..') && !path.isAbsolute(r); }
function cmpVer(a, b) {
  const x = String(a).split('.').map(n => parseInt(n, 10) || 0), y = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}

module.exports = PluginHost;
