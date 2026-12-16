// Run with electron tests/electron-smoke.cjs. Use a disposable profile and a local child in place of Java.
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-rpc-'));
process.env.APPDATA = tmp;
app.setPath('userData', tmp);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('lang', 'ru');
app.disableHardwareAcceleration();
const output = path.join(__dirname, '..', 'dist', 'checks');
fs.mkdirSync(output, { recursive: true });
const settingsDir = path.join(tmp, 'magma-launcher');
fs.mkdirSync(settingsDir);
const settingsFile = path.join(settingsDir, 'settings.json');
const readSettings = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
const node = require('child_process').execFileSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' }).trim();
fs.writeFileSync(settingsFile, JSON.stringify({
  language: 'ru', instanceJava: { '1.21.1': node }, autoBackupWorlds: false, noAnimations: true,
  noSeasonal: true, noBackground: true, pluginsEnabled: true, trafficSaver: true
}));
const version = '1.21.1';
const dir = path.join(tmp, '.minecraft', 'versions', version);
fs.mkdirSync(dir, { recursive: true });
const child = path.join(tmp, 'client.cjs');
fs.writeFileSync(child, "console.log('Minecraft client ready');setTimeout(() => {}, 6500)");
fs.writeFileSync(path.join(dir, version + '.json'), JSON.stringify({ id: version, mainClass: child, libraries: [] }));
fs.writeFileSync(path.join(dir, version + '.jar'), '');
const Manager = require('../scripts/minecraft-manager');
// Optional read-only scan of installed runtimes while all game writes stay in the test profile.
if (process.env.MGL_TEST_JAVA_DIR) {
  const source = Object.create(Manager.prototype);
  source.minecraftDir = process.env.MGL_TEST_JAVA_DIR;
  const scan = Manager.prototype.findRuntimeJavas.bind(source);
  Manager.prototype.findRuntimeJavas = scan;
}
Manager.prototype.buildJvmArgs = Manager.prototype.buildGameArgs = () => [];
let activity;
const RPC = require('../scripts/discord-ipc');
RPC.prototype.update = value => { activity = value; };
RPC.prototype.stop = () => { activity = null; };
app.on('browser-window-created', (_, win) => {
  win.setOpacity(0);
  win.setSkipTaskbar(true);
  win.show = () => win.showInactive();
  win.webContents.setBackgroundThrottling(false);
  win.webContents.on('console-message', (_, level, msg) => {
    if (level >= 3 && !msg.includes('ERR_NAME_NOT_RESOLVED')) console.error(msg);
  });
});
// Mock the provider only. Electron still uses the real OS-backed safeStorage.
const ely = require('../scripts/ely');
ely.authorize = async () => ({ code: 'test-code' });
ely.exchange = async () => ({ access: 'test-access', refresh: 'test-refresh', expires: Date.now() + 3600000 });
ely.profile = async () => ({ id: 'ely:01234567-89ab-cdef-0123-456789abcdef', name: 'DemoEly', provider: 'ely' });
ely.skin = async () => null;
require('../scripts/ely-agent').ensureAgent = async () => 'test-agent.jar';
let identity;
const launchGame = Manager.prototype.launchInstalled;
Manager.prototype.launchInstalled = async function (version, opts) {
  if (!opts.auth) return launchGame.call(this, version, opts);
  identity = { name: opts.username, auth: opts.auth };
  return true;
};
const plugin = path.join(tmp, 'test-plugin');
fs.mkdirSync(plugin);
const files = require('../scripts/plugin-template').files('portal', 'Портал');
for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(plugin, name), text);
fs.writeFileSync(path.join(plugin, 'readme.txt'), 'https://example.org/docs https://example.com/help');
require('electron').dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [plugin] });
require('../scripts/main');

async function check() {
  await app.whenReady();
  const win = BrowserWindow.getAllWindows()[0];
  const js = code => win.webContents.executeJavaScript(code);
  const waitFor = async (test, timeout = 12000) => {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      try { if (await test()) return; } catch {}
      await delay(150);
    }
    throw new Error('Timed out waiting for ' + test);
  };
  const shoot = async name => {
    await delay(550);
    const shot = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
    assert(!shot.isEmpty());
    fs.writeFileSync(path.join(output, name + '.png'), shot.toPNG());
  };
  await waitFor(() => js("window.MGL_UI?.currentView === 'home' && !document.querySelector('#splash')"), 45000);
  assert.equal(activity.details, 'Главное меню');
  await js("document.querySelector('#rail-account').click()");
  await waitFor(() => js("document.querySelectorAll('.profile-entry').length === 1"));
  await js("document.querySelector('#profile-nick').value='Alex'; document.querySelector('#profile-form').requestSubmit()");
  await waitFor(() => readSettings().username === 'Alex');
  await waitFor(() => js("document.querySelectorAll('.profile-entry').length === 2"));
  await shoot('accounts-alpha');
  assert.equal(typeof fetch, 'function');
  await js("document.querySelector('#profile-login').click()");
  await waitFor(() => readSettings().username === 'DemoEly');
  await waitFor(() => js("document.querySelectorAll('.profile-entry').length === 3"));
  assert.doesNotMatch(fs.readFileSync(path.join(settingsDir, 'accounts.json'), 'utf8'), /test-access|test-refresh/);
  assert.doesNotMatch(JSON.stringify(readSettings()), /test-access|test-refresh|sealed/);
  await shoot('accounts-ely-demo');
  const signedIn = await js("MGL_UI.getIpc().invoke('mc:launch', {folder:'1.21.1'})");
  assert(signedIn.ok, signedIn.error);
  assert.equal(identity.name, 'DemoEly');
  assert.equal(identity.auth.access, 'test-access');
  assert.equal(identity.auth.uuid, '0123456789abcdef0123456789abcdef');
  assert.equal(identity.auth.agent, 'test-agent.jar');
  await js("document.querySelector('.profile-select').click()");
  await waitFor(() => readSettings().username === 'Player_MGL');
  await js("document.querySelector('#rail-account').click()");
  await js("MGL_UI.setView('plugins')");
  await waitFor(() => js("!!document.querySelector('#pl-install-dir')"));
  const openPlugin = async () => {
    await js("document.querySelector('#pl-install-dir').click()");
    await waitFor(() => js("!!document.querySelector('.plugin-review details')"));
    assert.equal(await js("document.querySelectorAll('.plugin-links code').length"), 2);
  };
  await openPlugin();
  assert(!fs.existsSync(path.join(settingsDir, 'plugins', 'portal')));
  await js("document.querySelector('.plugin-review summary').click()");
  await shoot('plugin-review-alpha2');
  await js("document.querySelector('#app-modal .modal-cancel').click()");
  assert(!fs.existsSync(path.join(settingsDir, 'plugins', 'portal')));
  await openPlugin();
  await js("document.querySelector('#app-modal .modal-ok').click()");
  await waitFor(() => js("MglPlugins.active().includes('portal')"));
  await js("MGL_UI.setView('plugin.portal');document.querySelector('[data-isolated-action=\"1\"]').click()");
  await waitFor(() => js("document.querySelector('.plugin-copy').textContent.includes('192')"));
  await shoot('plugin-portal-alpha2');
  await js("MGL_UI.setView('mycontent')");
  await waitFor(() => activity.state === 'Моды');
  await js("MGL_UI.setView('settings')");
  await waitFor(() => activity.details === 'Настраивает лаунчер');
  const discord = "document.querySelector('[data-notifpref=discordPresence]')";
  await js(discord + '.click()');
  await waitFor(() => activity === null && readSettings().discordPresence === false);
  await js(discord + '.click()');
  await waitFor(() => activity?.details === 'Настраивает лаунчер');
  await shoot('discord-settings');
  await js("document.querySelector('[data-cz=theme].closed .cz-head')?.click(); document.querySelector('[data-theme-id=gold]').click()");
  await waitFor(() => readSettings().theme === 'gold');
  await js("MGL_UI.refresh(); document.querySelector('[data-cz=theme].closed .cz-head')?.click(); document.querySelector('[data-theme-id=gold]').scrollIntoView({block:'center',behavior:'instant'})");
  assert.equal(await js("document.querySelector('[data-theme-id=gold].active').title"), 'Уголь');
  assert.equal(await js("document.documentElement.style.getPropertyValue('--bg')"), '#000000');
  assert.equal(await js("document.documentElement.style.getPropertyValue('--accent')"), '#8B8B8B');
  await shoot('coal-theme');
  await js("document.querySelector('[data-theme-new]').click(); document.querySelector('#te-name').value='Уголь'; document.querySelector('#theme-editor').scrollIntoView({block:'center',behavior:'instant'})");
  await shoot('coal-palette');
  await js("document.querySelector('[data-te-cancel]').click(); MGL_UI.setView('home')");
  await shoot('coal-home');
  await js("MGL_UI.setView('settings')");
  if (process.env.MGL_TEST_JAVA_DIR) {
    await waitFor(() => js("document.querySelector('#java-found .jf-row.ok') !== null"));
    await js("document.querySelector('#java-found').closest('.settings-card').scrollIntoView({block:'center',behavior:'instant'})");
    console.log(await js("document.querySelector('#java-found').innerText"));
    await shoot('java-settings');
  }
  const toggle = "document.querySelector('[data-lo-toggle=minimizeGameLog]')";
  await js(toggle + ".click(); MGL_UI.refresh(); " + toggle + ".scrollIntoView({block:'center',behavior:'instant'})");
  await waitFor(() => readSettings().launchOptions.minimizeGameLog);
  await shoot('console-settings');
  await js("MGL_UI.setView('home')");
  const launch = "MGL_UI.getIpc().invoke('mc:launch', { folder: '1.21.1' })";
  assert.deepEqual(await js(launch), { ok: true });
  assert.equal(activity.details, 'Играет в 1.21.1');
  const hidden = "document.querySelector('#game-log').classList.contains('hidden')";
  const button = "document.querySelector('#game-log-toggle')";
  assert(await js(hidden));
  assert(await js(button + '.offsetWidth > 0'));
  await shoot('console-minimized');
  await js(button + '.click()');
  assert(!await js(hidden));
  assert(await js("document.querySelector('#game-log-body').textContent.includes('Minecraft client ready')"));
  await js("document.querySelector('#game-log-close').click()");
  assert(await js(button + '.offsetWidth > 0'));
  await waitFor(() => activity.details === 'Главное меню');
  await js("MGL_UI.setView('settings'); " + toggle + ".click(); MGL_UI.setView('home')");
  await waitFor(() => readSettings().launchOptions.minimizeGameLog === false);
  assert.deepEqual(await js(launch), { ok: true });
  assert(!await js(hidden));
  await waitFor(() => activity.details === 'Главное меню');
  console.log('PASS: navigation, Discord toggle, saved settings, both launch modes, early output, manual reopen, game exit');
}
const watchdog = setTimeout(() => app.exit(1), 150000);
check().then(() => { clearTimeout(watchdog); app.quit(); }, err => { console.error(err); app.exit(1); });
