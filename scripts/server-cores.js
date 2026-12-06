const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { spawn } = require('child_process');
const zip = require('./zip-extract');

const MOJANG = 'https://launchermeta.mojang.com/mc/game/version_manifest.json';
const PAPER = 'https://fill.papermc.io/v3/projects/paper';
const PURPUR = 'https://api.purpurmc.org/v2/purpur';
const FABRIC = 'https://meta.fabricmc.net/v2/versions';
const QUILT = 'https://meta.quiltmc.org/v3/versions';
const FORGE = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const FORGE_CATALOG = 'https://files.minecraftforge.net/net/minecraftforge/forge';
const NEOFORGE = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';
const NEO_VERSIONS = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge';
const CORES = new Set(['vanilla', 'paper', 'purpur', 'fabric', 'quilt', 'forge', 'neoforge']);
const MOD_CORES = new Set(['fabric', 'quilt', 'forge', 'neoforge']);
const JAR = 'server.jar';

function neoPrefix(mcVersion) {
  const [major, minor, patch = '0'] = mcVersion.split('.');
  return major === '1' ? `${minor}.${patch}.` : `${major}.${minor}.${patch}.`;
}

function installerServerJar(dir, installer, mcVersion) {
  const archive = fs.readFileSync(path.join(dir, installer));
  const profile = zip.listEntries(archive).find(entry => entry.name === 'install_profile.json');
  const template = profile && JSON.parse(zip.readFile(archive, profile).toString('utf8')).serverJarPath;
  if (!template) return null;
  const filename = template.replace('{ROOT}/', '').replace('{LIBRARY_DIR}', 'libraries')
    .replaceAll('{MINECRAFT_VERSION}', mcVersion);
  const relative = path.relative(dir, path.resolve(dir, filename));
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) && !/[{}]/.test(relative) ? relative : null;
}

function launchArgs(dir, launch = { jar: JAR }) {
  const target = launch.argsFile || launch.jar;
  const absolute = path.resolve(dir, target);
  const relative = path.relative(dir, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) ||
      !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
    throw new Error('Файл запуска сервера не найден');
  }
  return launch.argsFile ? ['@' + target, 'nogui'] : ['-jar', target, 'nogui'];
}

function runInstaller(java, args, dir, send) {
  return new Promise((resolve, reject) => {
    const child = spawn(java, args, { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        output = (output + chunk).slice(-4000);
        const lastLine = chunk.trim().split(/\r?\n/).pop();
        if (lastLine) send(85, lastLine.slice(0, 180));
      });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(`Установка ядра завершилась с ошибкой (${code ?? signal}): ${output.trim().slice(-500)}`));
    });
    const timeout = setTimeout(() => child.kill(), 10 * 60 * 1000);
  });
}

module.exports = function createServerCores({ httpsJson, downloadFile }) {
  const catalogs = new Map();
  function catalog(url) {
    const cached = catalogs.get(url);
    if (cached && cached.expires > Date.now()) return cached.data;
    const data = httpsJson(url).catch(error => {
      if (catalogs.get(url)?.data === data) catalogs.delete(url);
      throw error;
    });
    catalogs.set(url, { data, expires: Date.now() + 5 * 60 * 1000 });
    return data;
  }

  async function availableVersions(core) {
    if (!CORES.has(core)) throw new Error('Неизвестное ядро сервера');
    const manifest = await catalog(MOJANG);
    const releases = manifest.versions.filter(v => v.type === 'release').map(v => v.id);
    let supported;
    switch (core) {
      case 'vanilla': return releases.slice(0, 60);
      case 'paper': supported = Object.values((await catalog(PAPER)).versions).flat(); break;
      case 'purpur': supported = (await catalog(PURPUR)).versions; break;
      case 'fabric': supported = (await catalog(FABRIC + '/intermediary')).map(v => v.version); break;
      case 'quilt': supported = (await catalog(QUILT + '/hashed')).map(v => v.version); break;
      case 'forge': {
        const versions = await catalog(FORGE_CATALOG + '/maven-metadata.json');
        supported = Object.keys(versions).filter(v => {
          const [major, minor, patch = 0] = v.split('.').map(Number);
          return major > 1 || minor > 7 || (minor === 7 && patch >= 10);
        });
        break;
      }
      case 'neoforge': {
        const versions = (await catalog(NEO_VERSIONS)).versions;
        supported = releases.filter(mc => versions.some(v => v.startsWith(neoPrefix(mc))));
        break;
      }
    }
    const supportedSet = new Set(supported);
    return releases.filter(mc => supportedSet.has(mc));
  }

  async function download(dir, filename, { url, hash, algorithm }, send, from = 30, to = 60) {
    const file = path.join(dir, filename);
    await downloadFile(url, file, (done, total) => {
      if (total) send(from + Math.floor(Math.min(done / total, 1) * (to - from)), `Скачано ${(done / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} МБ`);
    }, { idleTimeout: 60000 });
    if (!hash) return;
    const checksum = createHash(algorithm);
    for await (const chunk of fs.createReadStream(file)) checksum.update(chunk);
    if (checksum.digest('hex') !== hash.toLowerCase()) throw new Error('Контрольная сумма загруженного файла не совпадает');
  }

  async function install({ core, mcVersion, dir, getJava, fallbackJavaMajor, send }) {
    send(5, 'Поиск версии…');
    if (!(await availableVersions(core)).includes(mcVersion)) throw new Error('Ядро недоступно для этой версии Minecraft');
    const manifest = await catalog(MOJANG);
    const version = await httpsJson(manifest.versions.find(v => v.id === mcVersion).url);
    const vanilla = version.downloads?.server;
    let javaMajor = version.javaVersion?.majorVersion || fallbackJavaMajor;
    const mc = encodeURIComponent(mcVersion);
    let coreVersion;
    let artifact;
    let installerArgs;
    let launch = { jar: JAR };

    switch (core) {
      case 'vanilla': {
        if (!vanilla?.url) throw new Error('У этой версии нет серверного jar');
        artifact = { url: vanilla.url, hash: vanilla.sha1, algorithm: 'sha1' };
        break;
      }
      case 'paper': {
        const builds = await httpsJson(`${PAPER}/versions/${mc}/builds`);
        const build = builds.find(b => b.channel === 'STABLE' && b.downloads?.['server:default']);
        if (!build) throw new Error('Для этой версии нет стабильной сборки Paper');
        const server = build.downloads['server:default'];
        artifact = { url: server.url, hash: server.checksums?.sha256, algorithm: 'sha256' };
        coreVersion = String(build.id);
        break;
      }
      case 'purpur': {
        const build = await httpsJson(`${PURPUR}/${mc}/latest`);
        coreVersion = String(build.build);
        artifact = { url: `${PURPUR}/${mc}/${encodeURIComponent(coreVersion)}/download`, hash: build.md5, algorithm: 'md5' };
        break;
      }
      case 'fabric': {
        const [loaders, installers] = await Promise.all([httpsJson(`${FABRIC}/loader/${mc}`), catalog(FABRIC + '/installer')]);
        const loader = loaders.find(v => v.loader?.stable) || loaders[0];
        const installer = installers.find(v => v.stable);
        if (!loader?.loader?.version || !installer) throw new Error('Серверный загрузчик Fabric недоступен');
        coreVersion = loader.loader.version;
        launch = { jar: 'fabric-server-launch.jar' };
        artifact = { url: `${FABRIC}/loader/${mc}/${encodeURIComponent(coreVersion)}/${encodeURIComponent(installer.version)}/server/jar` };
        break;
      }
      case 'quilt': {
        const [loaders, installers] = await Promise.all([httpsJson(`${QUILT}/loader/${mc}`), catalog(QUILT + '/installer')]);
        const versions = loaders.map(v => v.loader?.version).filter(Boolean);
        versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
        coreVersion = versions.find(v => !v.includes('-')) || versions[0];
        if (!coreVersion || !installers[0]) throw new Error('Серверный загрузчик Quilt недоступен');
        const installer = installers[0];
        artifact = { url: installer.url, hash: installer.hashes?.sha256, algorithm: 'sha256' };
        installerArgs = ['install', 'server', mcVersion, coreVersion, '--install-dir=.'];
        launch = { jar: 'quilt-server-launch.jar' };
        break;
      }
      case 'forge': {
        const [metadata, promotions] = await Promise.all([
          catalog(FORGE_CATALOG + '/maven-metadata.json'),
          catalog(FORGE_CATALOG + '/promotions_slim.json').catch(() => null)
        ]);
        const versions = metadata[mcVersion];
        const promoted = promotions?.promos?.[mcVersion + '-recommended'] || promotions?.promos?.[mcVersion + '-latest'];
        const full = versions.find(v => v === `${mcVersion}-${promoted}` || v.startsWith(`${mcVersion}-${promoted}-`)) || versions.at(-1);
        coreVersion = full.slice(mcVersion.length + 1);
        artifact = { url: `${FORGE}/${full}/forge-${full}-installer.jar` };
        installerArgs = ['--installServer'];
        const argsFile = process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt';
        launch = { argsFile: `libraries/net/minecraftforge/forge/${full}/${argsFile}` };
        break;
      }
      case 'neoforge': {
        const versions = (await catalog(NEO_VERSIONS)).versions.filter(v => v.startsWith(neoPrefix(mcVersion)));
        coreVersion = versions.findLast(v => !v.includes('-')) || versions.at(-1);
        artifact = { url: `${NEOFORGE}/${coreVersion}/neoforge-${coreVersion}-installer.jar` };
        installerArgs = ['--installServer'];
        const argsFile = process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt';
        launch = { argsFile: `libraries/net/neoforged/neoforge/${coreVersion}/${argsFile}` };
        break;
      }
    }

    // Старые сборки Paper и Purpur требуют Java 17 для версий 1.17–1.19.
    if ((core === 'paper' || core === 'purpur') && /^1\.(17|18|19)(\.|$)/.test(mcVersion)) javaMajor = 17;
    const file = installerArgs ? 'core-installer.jar' : launch.jar;
    send(30, 'Скачивание ядра…');
    await download(dir, file, artifact, send, 30, MOD_CORES.has(core) ? 48 : 60);
    let baseJar;
    if (core === 'fabric') baseJar = path.join('.fabric', 'server', `${mcVersion}-server.jar`);
    if (core === 'quilt') baseJar = JAR;
    if (core === 'forge' || core === 'neoforge') baseJar = installerServerJar(dir, file, mcVersion);
    if (baseJar) {
      if (!vanilla?.url) throw new Error('У этой версии нет серверного jar');
      fs.mkdirSync(path.dirname(path.join(dir, baseJar)), { recursive: true });
      send(48, 'Скачивание server.jar…');
      await download(dir, baseJar, { url: vanilla.url, hash: vanilla.sha1, algorithm: 'sha1' }, send, 48, 60);
    }
    if (installerArgs) {
      send(62, 'Подготовка Java…');
      const java = await getJava(javaMajor, (progress, status) => send(62 + Math.floor(progress / 10), status));
      send(75, 'Установка ядра…');
      await runInstaller(java, ['-jar', file, ...installerArgs], dir, send);
      if (core === 'forge' && !fs.existsSync(path.join(dir, launch.argsFile))) {
        const jar = fs.readdirSync(dir).find(name => /^forge-.+\.jar$/i.test(name) && !/-installer\.jar$/i.test(name));
        if (jar) launch = { jar };
      }
      fs.rmSync(path.join(dir, file));
    }
    launchArgs(dir, launch);
    if (MOD_CORES.has(core)) fs.mkdirSync(path.join(dir, 'mods'), { recursive: true });
    else if (core !== 'vanilla') fs.mkdirSync(path.join(dir, 'plugins'), { recursive: true });
    return { core, coreVersion, javaMajor, launch };
  }

  return { availableVersions, install, launchArgs };
};
