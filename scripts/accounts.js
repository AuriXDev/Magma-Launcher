'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ely = require('./ely');

class Accounts {
  constructor(settings, storage, api = ely) {
    this.storage = storage;
    this.api = api;
    this.settings = settings;
    this.file = path.join(settings.dir, 'accounts.json');
    this.pending = new Map();
    this.status = new Map();
    const first = { id: randomUUID(), provider: 'local', name: settings.get('username') || 'Player_MGL' };
    this.data = { active: first.id, profiles: [first], bindings: {} };
    if (fs.existsSync(this.file)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (!data.profiles.some(p => p.id === data.active) || !data.bindings ||
            !data.profiles.every(p => typeof p.name === 'string' && ['local','ely'].includes(p.provider)))
          throw new Error();
        this.data = data;
      } catch { this.damaged = true; }
    }
    if (!this.damaged) this.sync();
  }
  find(id = this.data.active) { return this.data.profiles.find(p => p.id === id); }
  sync() {
    if (this.settings.get('username') !== this.find().name || 'mglAuth' in this.settings.data) {
      delete this.settings.data.mglAuth;
      this.settings.set('username', this.find().name);
      this.settings.save();
    }
  }
  save(next) {
    if (this.damaged) throw new Error('Файл accounts.json повреждён. Исходный файл сохранён.');
    try {
      fs.mkdirSync(this.settings.dir, { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(next), { mode: 0o600 });
      fs.renameSync(this.file + '.tmp', this.file);
    } catch { throw new Error('Не удалось сохранить аккаунты'); }
    this.data = next;
    this.sync();
  }
  snapshot() {
    const { active, bindings, profiles } = this.data;
    return { active, bindings: { ...bindings }, damaged: !!this.damaged,
      profiles: profiles.map(({ id, name, provider }) => ({ id, name, provider, status: this.status.get(id) })) };
  }
  select(id) {
    if (!this.find(id)) throw new Error('Профиль не найден');
    this.save({ ...this.data, active: id });
  }
  local(value, rename = false) {
    const name = String(value || '').trim();
    if (!/^[a-zA-Z0-9_]{1,16}$/.test(name)) throw new Error('Ник — от 1 до 16 символов A–Z, 0–9 или _');
    if (rename && this.find().provider !== 'local') throw new Error('Ник Ely.by изменяется на сайте');
    const id = rename ? this.data.active : randomUUID();
    if (this.data.profiles.some(p => p.provider === 'local' && p.id !== id && p.name.toLowerCase() === name.toLowerCase()))
      throw new Error('Такой локальный профиль уже есть');
    this.put({ id, name, provider: 'local' }, true);
  }
  put(profile, activate) {
    const profiles = this.data.profiles.slice();
    const i = profiles.findIndex(p => p.id === profile.id);
    if (i < 0) profiles.push(profile);
    else profiles[i] = profile;
    this.save({ ...this.data, profiles, active: activate ? profile.id : this.data.active });
  }
  remove(id) {
    const profiles = this.data.profiles.filter(p => p.id !== id);
    const local = profiles.find(p => p.provider === 'local');
    if (!local) throw new Error('Оставьте хотя бы один локальный профиль');
    const bindings = Object.fromEntries(Object.entries(this.data.bindings).filter(([, value]) => value !== id));
    this.save({ profiles, bindings, active: this.data.active === id ? local.id : this.data.active });
    this.status.delete(id);
  }
  bind(instance, id) {
    if (!instance || (id && !this.find(id))) throw new Error('Сборка или профиль не найдены');
    const bindings = { ...this.data.bindings, [instance]: id };
    if (!id) delete bindings[instance];
    this.save({ ...this.data, bindings });
  }
  launchName(instance) {
    if (this.damaged) throw new Error('Файл accounts.json повреждён. Исходный файл сохранён.');
    const id = instance && Object.hasOwn(this.data.bindings, instance) ? this.data.bindings[instance] : this.data.active;
    const profile = this.find(id);
    if (!profile) throw new Error('Профиль не найден');
    if (profile.provider !== 'local') throw new Error('Alpha 1 поддерживает вход в Ely.by. Для запуска игры выберите локальный профиль.');
    return profile.name;
  }
  checkStorage() {
    if (!this.storage.isEncryptionAvailable() || this.storage.getSelectedStorageBackend?.() === 'basic_text')
      throw new Error('Защищённое хранилище ОС недоступно');
  }
  encrypt(session) {
    this.checkStorage();
    return this.storage.encryptString(JSON.stringify(session)).toString('base64');
  }
  async login(open) {
    if (this.controller) throw new Error('Вход уже выполняется');
    this.checkStorage();
    const ctrl = this.controller = new AbortController();
    try {
      const fields = await this.api.authorize(open, ctrl.signal);
      const session = await this.api.exchange({ grant_type: 'authorization_code', ...fields });
      const profile = await this.api.profile(session);
      if (ctrl.signal.aborted) throw new Error('Вход отменён');
      this.put({ ...profile, sealed: this.encrypt(session) }, true);
      this.status.set(profile.id, 'ready');
    } finally { this.controller = null; }
  }
  refresh(id, force = false) {
    if (this.pending.has(id)) return this.pending.get(id);
    const task = this.renew(id, force).finally(() => this.pending.delete(id));
    this.pending.set(id, task);
    return task;
  }
  async renew(id, force) {
    let p = this.find(id);
    if (!p || p.provider !== 'ely' || (!force && this.status.get(id) === 'expired')) return;
    try {
      this.checkStorage();
      let session;
      try { session = JSON.parse(this.storage.decryptString(Buffer.from(p.sealed, 'base64'))); }
      catch { this.status.set(id, 'expired'); return; }
      if (session.expires <= Date.now() + 120000) {
        session = await this.api.exchange({ grant_type: 'refresh_token', refresh_token: session.refresh });
        if (this.find(id) !== p) return;
        const renewed = { ...p, sealed: this.encrypt(session) };
        this.put(renewed, false);
        p = renewed;
        force = true;
      }
      if (force || this.status.get(id) !== 'ready') {
        const profile = await this.api.profile(session);
        if (this.find(id) !== p) return;
        if (profile.id !== id) { this.status.set(id, 'expired'); return; }
        if (profile.name !== p.name) this.put({ ...p, name: profile.name }, false);
      }
      this.status.set(id, 'ready');
    } catch (error) {
      if (this.find(id) === p) this.status.set(id, error.expired ? 'expired' : 'unavailable');
    }
  }
}
module.exports = Accounts;
