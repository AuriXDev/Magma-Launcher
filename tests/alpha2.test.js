'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Manager = require('../scripts/minecraft-manager');
const { ensureAgent } = require('../scripts/ely-agent');
const { getQuickJS } = require('quickjs-emscripten');
const { createSandbox } = require('../scripts/plugin-sandbox');
const { readPackage, findLinks } = require('../scripts/plugin-package');
const { ZipWriter } = require('../scripts/zip-write');
const PluginHost = require('../scripts/plugin-host');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-alpha2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('Ely.by credentials replace offline values in modern, inherited, legacy and fallback arguments', t => {
  const manager = new Manager(temp(t));
  const auth = { uuid: 'a'.repeat(32), access: 'fake-access' };
  const args = ['--username', '${auth_player_name}', '--uuid', '${auth_uuid}', '--accessToken', '${auth_access_token}', '--userType', '${user_type}'];
  for (const version of [{ arguments: { game: args } }, { inheritsFrom: '1.20.1', arguments: { game: args } }, { minecraftArguments: args.join(' ') }, {}]) {
    const actual = manager.buildGameArgs(version, { username: 'Test', auth });
    assert(actual.includes(auth.uuid) && actual.includes(auth.access) && actual.includes('mojang'));
    const local = manager.buildGameArgs(version, { username: 'Test' });
    assert(!local.includes(auth.access) && !local.includes(auth.uuid));
  }
});
test('corrupt authlib agent is rejected, parallel requests use one download', async t => {
  const dir = temp(t);
  let n = 0;
  const bad = async () => { n++; return Buffer.from('wrong bytes'); };
  await assert.rejects(Promise.all([ensureAgent(dir, bad), ensureAgent(dir, bad)]), /SHA-256/);
  assert.equal(n, 1);
  assert(!fs.existsSync(path.join(dir, 'libraries')));
});

test('plugins see no launcher, files, network, host APIs or other plugin state', async t => {
  await getQuickJS();
  const a = createSandbox(["globalThis.flag = 'private'; api.card('A','one')"]);
  t.after(() => a.dispose());
  const b = createSandbox([`const keys = ['flag','process','document','window','require','electron','ipcRenderer',
    'fetch','XMLHttpRequest','WebSocket','localStorage','navigator','MGL_UI','Date','Intl'];
    api.card('B', keys.filter(k => typeof globalThis[k] !== 'undefined').join(',') + Object.keys(api));`]);
  t.after(() => b.dispose());
  assert.equal(b.cards[0].text, 'card');
  assert.throws(() => createSandbox(['while(true) {}']), /изолированного/);
});

test('ZIP review scans all files and installs only reviewed bytes after consent', async t => {
  await getQuickJS();
  const dir = temp(t);
  const settings = { dir, data: {}, get(k) { return this.data[k]; }, update(patch) { Object.assign(this.data, patch); }, save() {} };
  const host = new PluginHost({ settings, sendRenderer() {}, launcherVersion: '2.1.0' });
  t.after(() => { host.cancel(); host.unloadAll(); });
  const file = path.join(dir, 'portal.zip');
  const zip = new ZipWriter(file);
  for (const [name, data] of Object.entries(require('../scripts/plugin-template').files('portal', 'Demo')))
    zip.add('nested/' + name, Buffer.from(data));
  zip.add('nested/docs/test.md', Buffer.from('https://example.org/docs https://example.org/docs'));
  zip.add('notes.txt', Buffer.from('wss://example.com/socket'));
  zip.finish();
  const first = host.review(file);
  assert.deepEqual(first.links.sort(), ['https://example.org/docs','wss://example.com/socket']);
  host.cancel(first.ticket);
  assert.throws(() => host.install(first.ticket));
  assert.equal(host.scan().length, 0);
  const second = host.review(file);
  fs.writeFileSync(file, 'changed');
  host.install(second.ticket);
  assert.equal(host.describe().plugins[0].mainActive, true);
  host.click('portal', 1);
  assert.match(host.describe().plugins[0].cards[0].text, /192/);
  const installed = path.join(host.root, 'portal');
  assert.equal(readPackage(installed).id, 'portal');
  fs.writeFileSync(path.join(installed, 'extra.txt'), 'https://example.com/replaced');
  host.reload('portal');
  assert(!host.loaded.has('portal'));
  assert.match(host.describe().plugins[0].disabledReason, /ссылки/);
});

test('escaped URLs, IP addresses and bare domains are detected', () => {
  assert.deepEqual([...findLinks('https:\\/\\/example.org/one 192.0.2.1:8080 example.io')], ['https://example.org/one','192.0.2.1:8080','example.io']);
});
