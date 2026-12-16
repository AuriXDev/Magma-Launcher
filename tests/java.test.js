'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const MinecraftManager = require('../scripts/minecraft-manager');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-java-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const manager = new MinecraftManager(dir);
  manager.scanSystemJavas = () => [];
  function install(file, version) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    fs.writeFileSync(path.join(path.dirname(file), '..', 'release'), 'JAVA_VERSION="' + version + '"');
    return file;
  }
  return { manager, install, dir };
}

test('settings and automatic launch see the same Mojang Java 8, 17, 21 and 25', async t => {
  const { manager: m, install } = fixture(t);
  for (const major of [8, 17, 21, 25]) {
    const file = install(m.javaRuntimePath(m.pickJavaComponent(major)), major === 8 ? '1.8.0_51' : major + '.0.1');
    const list = m.scanAvailableJavas();
    assert.equal(m.findSystemJava(major, list), file);
    assert.equal(m.resolveLaunchJava(major), file);
    assert.equal(await m.ensureJava(major), file);
    assert.equal(list.filter(j => j.major === major && j.vendor === 'Mojang').length, 1);
    fs.unlinkSync(file);
    assert.equal(m.findSystemJava(major), null);
  }
});

test('the exact runtime beats fallback versions, and a manual override wins on launch', t => {
  const { manager: m, install, dir } = fixture(t);
  const newer = install(path.join(dir, 'jdk-21', 'bin', 'javaw.exe'), '21.0.13');
  m.scanSystemJavas = () => [{ javaw: newer, major: 21, rank: 0 }];
  assert.equal(m.resolveLaunchJava(8), null);
  assert.equal(m.resolveLaunchJava(17), newer);
  assert.equal(m.resolveLaunchJava(25), null);
  const exact = install(m.javaRuntimePath('java-runtime-gamma'), '17.0.15');
  assert.equal(m.resolveLaunchJava(17), exact);
  assert.equal(m.resolveLaunchJava(17, newer), newer);
  assert.equal(m.scanAvailableJavas(exact).length, 2);
  const custom = install(path.join(dir, 'custom', 'bin', 'java.exe'), '25.0.1');
  assert.equal(m.findSystemJava(25, m.scanAvailableJavas(custom)), custom);
});
