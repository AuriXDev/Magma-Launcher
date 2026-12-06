const { execFile } = require('child_process');
const { createHash, randomUUID } = require('crypto');
const { isIPv4 } = require('net');
const path = require('path');
const { promisify } = require('util');

const run = promisify(execFile);
const LEASE_SECONDS = 1200;
const RENEW_MS = 10 * 60 * 1000;

function isPublicIPv4(ip) {
  if (!isIPv4(ip)) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return a > 0 && a < 224 && !(
    a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

async function allowWindowsTcp(java, port) {
  // Only a fixed firewall command and JSON data are passed to elevated PowerShell.
  const name = 'MagmaLauncher.Minecraft.' + createHash('sha256').update(java.toLowerCase() + ':' + port).digest('hex').slice(0, 24);
  const data = Buffer.from(JSON.stringify({ java, port, name }), 'utf8').toString('base64');
  const read = `$rule = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json`;
  const elevated = `
    $ErrorActionPreference = 'Stop'
    ${read}
    if (-not (Get-NetFirewallRule -Name $rule.name -ErrorAction SilentlyContinue | Where-Object Enabled -eq 'True')) {
      Remove-NetFirewallRule -Name $rule.name -ErrorAction SilentlyContinue
      New-NetFirewallRule -Name $rule.name -DisplayName 'Magma Launcher Minecraft' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $rule.port -Program $rule.java -Profile Any | Out-Null
    }
  `;
  const encode = script => Buffer.from(script, 'utf16le').toString('base64');
  const exe = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `
    $ErrorActionPreference = 'Stop'
    ${read}
    $existing = Get-NetFirewallRule -Name $rule.name -ErrorAction SilentlyContinue
    if ($existing | Where-Object Enabled -eq 'True') { exit 0 }
    $process = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList '-NoProfile -NonInteractive -EncodedCommand ${encode(elevated)}'
    exit $process.ExitCode
  `;
  try {
    await run(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(script)], { windowsHide: true, timeout: 90000 });
  } catch {
    throw new Error('Windows не разрешила открыть порт в брандмауэре');
  }
}

function withTimeout(promise, milliseconds) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Роутер не ответил на запрос UPnP')), milliseconds); })
  ]).finally(() => clearTimeout(timer));
}

async function publish({ java, port, bind, active, onLost }) {
  if (process.platform !== 'win32') throw new Error('Автоматический внешний доступ доступен в Windows');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Некорректный порт сервера');
  const { default: UpnpClient } = await import('@silentbot1/nat-api/lib/upnp/index.js');
  const router = new UpnpClient();
  const description = 'Magma Minecraft ' + randomUUID().slice(0, 12);
  const external = [['NewRemoteHost', ''], ['NewExternalPort', port], ['NewProtocol', 'TCP']];
  let gateway, renewal, closing, mapped = false;
  let operation = Promise.resolve();

  async function existingMapping() {
    try {
      const data = await withTimeout(gateway.run('GetSpecificPortMappingEntry', external), 4000);
      const found = Object.entries(data).find(([key]) => key.endsWith('GetSpecificPortMappingEntryResponse'))?.[1];
      if (!found) throw new Error('Роутер не подтвердил состояние TCP-порта');
      return found;
    } catch (error) {
      if (error.message === 'The specified value does not exist in the array') return null;
      throw error;
    }
  }

  function close() {
    closing ||= (async () => {
      clearTimeout(renewal);
      try {
        await withTimeout(operation.catch(() => {}), 5000);
        if (mapped && (await existingMapping())?.NewPortMappingDescription === description) {
          await withTimeout(gateway.run('DeletePortMapping', external), 4000);
        }
      } catch { /* The temporary mapping expires if the router is unreachable. */ }
      await router.destroy();
    })();
    return closing;
  }

  try {
    const discovered = await withTimeout(router.findGateway(), 6000).catch(() => {
      throw new Error('Роутер не ответил на запрос UPnP');
    });
    gateway = discovered.gateway;
    const lan = discovered.address;
    if (!isIPv4(lan) || (bind && bind !== '0.0.0.0' && bind !== lan && bind !== '::')) {
      throw new Error('Адрес server-ip не совпадает с адресом ПК в сети роутера');
    }
    const data = await withTimeout(gateway.run('GetExternalIPAddress', []), 6000);
    const wan = Object.entries(data).find(([key]) => key.endsWith('GetExternalIPAddressResponse'))?.[1]?.NewExternalIPAddress;
    if (!isPublicIPv4(wan)) throw new Error('У роутера нет публичного IPv4. Возможен CGNAT или второй роутер');
    if (await existingMapping()) throw new Error('Этот внешний TCP-порт уже используется на роутере');
    if (!active()) throw new Error('Сервер уже остановлен');
    await allowWindowsTcp(java, port);
    if (!active()) throw new Error('Сервер уже остановлен');
    if (await existingMapping()) throw new Error('Этот внешний TCP-порт уже используется на роутере');
    if (!active()) throw new Error('Сервер уже остановлен');
    const args = [...external, ['NewInternalPort', port], ['NewInternalClient', lan],
      ['NewEnabled', 1], ['NewPortMappingDescription', description], ['NewLeaseDuration', LEASE_SECONDS]];
    const add = () => gateway.run('AddPortMapping', args).then(() => { mapped = true; });
    operation = add();
    await withTimeout(operation, 6000);
    if (!active()) throw new Error('Сервер уже остановлен');

    const refresh = () => {
      renewal = setTimeout(async () => {
        if (closing || !active()) return;
        try {
          const existing = await existingMapping();
          if (existing && existing.NewPortMappingDescription !== description) throw new Error('Этот внешний TCP-порт уже используется на роутере');
          if (closing || !active()) return;
          operation = add();
          await withTimeout(operation, 6000);
          if (!closing) refresh();
        } catch (error) {
          if (!closing) onLost(error);
          await close();
        }
      }, RENEW_MS);
      renewal.unref();
    };
    refresh();
    return { address: `${wan}:${port}`, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { publish, isPublicIPv4 };
