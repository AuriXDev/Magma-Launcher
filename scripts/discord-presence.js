'use strict';

const DiscordIPC = require('./discord-ipc');
const { t } = require('./i18n');

const views = {
  home: 'Главное меню', news: 'Читает новости', library: 'Просматривает библиотеку',
  packs: 'Выбирает сборку', pack: 'Настраивает сборку', servers: 'Выбирает сервер',
  skins: 'Выбирает скин', plugins: 'Настраивает плагины', settings: 'Настраивает лаунчер',
  sessions: 'Просматривает активные сессии', browse: 'Просматривает контент на Modrinth',
  mycontent: 'Просматривает свой контент'
};
const types = { mod: 'Моды', shader: 'Шейдеры', resourcepack: 'Текстуры', modpack: 'Модпаки', world: 'Миры' };
const loaders = { forge: 'Forge', fabric: 'Fabric', quilt: 'Quilt', neoforge: 'NeoForge' };

function label(value) {
  const text = String(value || '').replace(/§./g, '').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, 128).join('');
}

function versionText(mc, loader) {
  const suffix = Object.hasOwn(loaders, loader) ? ' (' + loaders[loader] + ')' : '';
  return label(mc) + suffix;
}

// Не публикуем числовые адреса, порт и имена локальных машин.
function serverLabel(address, name) {
  const host = String(address).replace(/:\d+$/, '').toLowerCase();
  const title = label(name);
  if (title && title.toLowerCase() !== host && title.toLowerCase() !== String(address).toLowerCase()
      && !/(?:\d{1,3}\.){3}\d{1,3}|::/.test(title)) return title;
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) && !/\.(local|lan|internal)$/.test(host) ? host : '';
}

class DiscordPresence {
  constructor(findServer, rpc = new DiscordIPC()) {
    this.findServer = findServer;
    this.rpc = rpc;
    this.started = Date.now();
    this.view = 'home';
    this.games = new Map();
    this.installs = new Map();
  }

  enable(enabled) {
    this.enabled = enabled;
    if (enabled) this.refresh();
    else this.rpc.stop();
  }

  navigate(view, type) {
    this.view = Object.hasOwn(views, view) ? view : 'home';
    this.type = Object.hasOwn(types, type) ? type : null;
    this.refresh();
  }

  installing(mc, loader) {
    const id = Symbol();
    this.installs.set(id, versionText(mc, loader));
    this.refresh();
    return () => { this.installs.delete(id); this.refresh(); };
  }

  start(key, { mc, loader, name, quickPlay, startedAt, gameDir }) {
    const game = { version: versionText(mc, loader), name: label(name), startedAt, gameDir };
    this.games.set(key, game);
    if (quickPlay?.type === 'multiplayer') {
      this.join(game, quickPlay.value, quickPlay.name);
    } else {
      game.single = quickPlay?.type === 'singleplayer';
      game.realms = quickPlay?.type === 'realms';
      this.refresh();
    }
  }

  join(game, address, name) {
    const normalized = String(address).toLowerCase().replace(/:25565$/, '');
    if (game.address === normalized) return;
    game.address = normalized;
    game.server = serverLabel(address, name || this.findServer(normalized, game.gameDir));
    game.single = game.realms = false;
    this.refresh();
  }

  // Vanilla и Forge пишут адрес при подключении из самой игры. Строки чата игнорируем.
  log(key, line) {
    const game = this.games.get(key);
    if (!game || !line || line.length > 1024) return;
    const match = line.match(/^\[[\d:., ]+\] \[(?:Render thread|Client thread|Server thread)\/(?:INFO|WARN|ERROR)\](?: \[[^\]]+\])?: (.+)$/);
    if (!match) return;
    const message = match[1];
    const connect = message.match(/^Connecting to ([\w.:\[\]-]+), (\d{1,5})$/);
    if (connect) return this.join(game, connect[1] + ':' + connect[2]);
    const single = /^Starting integrated minecraft server/i.test(message);
    if (!single && !/^(?:Disconnected from server|Couldn't connect to server|Failed to connect to the server|Stopping server|Returning to main menu|Lost connection)/i.test(message)) return;
    game.address = game.server = null;
    game.realms = false;
    game.single = single;
    this.refresh();
  }

  exit(key) {
    this.games.delete(key);
    this.refresh();
  }

  refresh() {
    if (!this.enabled) return;
    const game = Array.from(this.games.values()).at(-1);
    let details = t(views[this.view]), state;
    if (game) {
      const { name, version, address, server } = game;
      if (address) {
        details = server ? t('Играет на') + ' ' + server : t('Играет на сервере');
        state = name ? name + ' · ' + version : version;
      } else {
        details = t('Играет в') + ' ' + (name || version);
        state = [name && version, game.single && t('Одиночная игра'), game.realms && 'Realms'].filter(Boolean).join(' · ');
      }
    } else if (this.installs.size) {
      details = t('Устанавливает Minecraft');
      state = Array.from(this.installs.values()).at(-1);
    } else if (this.type) {
      state = t(types[this.type]);
    }
    const activity = {
      details: label(details),
      timestamps: { start: Math.floor((game?.startedAt || this.started) / 1000) },
      assets: { large_image: 'logo', large_text: 'Magma Launcher' }
    };
    if (state) activity.state = label(state);
    this.rpc.update(activity);
  }
}

module.exports = DiscordPresence;
