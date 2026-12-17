'use strict';
const { app, BrowserWindow, net, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-alpha4-'));
process.env.APPDATA = tmp;
app.setPath('userData', tmp);
const live = process.env.MGL_TEST_MODRINTH === '1';
if (!live) app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
app.commandLine.appendSwitch('lang','ru');
app.disableHardwareAcceleration();
const output = path.join(__dirname,'..','dist','checks');
fs.mkdirSync(output,{ recursive:true });
const settings = path.join(tmp,'magma-launcher');
fs.mkdirSync(settings);
fs.writeFileSync(path.join(settings,'settings.json'),JSON.stringify({ language:'ru',noAnimations:true,noSeasonal:true,pluginsEnabled:false,trafficSaver:true,discordPresence:false }));
const version = '1.21.1';
const dir = path.join(tmp,'.minecraft','versions',version);
fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(path.join(dir,version+'.json'),JSON.stringify({id:version,libraries:[]}));
fs.writeFileSync(path.join(dir,version+'.jar'),'');
app.on('browser-window-created',(_,win) => {
  win.setOpacity(0); win.setSkipTaskbar(true); win.show = () => win.showInactive();
  win.webContents.setBackgroundThrottling(false);
  win.webContents.on('console-message',(_,level,msg) => {
    if (level >= 2 && !msg.includes('ERR_NAME_NOT_RESOLVED')) console.log(msg.slice(0,350));
  });
});

const loader = 'fabric-loader-0.16.14-1.21.1';
const fabricDir = path.join(dir,'..',loader);
fs.mkdirSync(fabricDir);
fs.writeFileSync(path.join(fabricDir,loader+'.json'),JSON.stringify({
  id:loader, inheritsFrom:version, libraries:[{name:'net.fabricmc:fabric-loader:0.16.14'}]
}));
fs.writeFileSync(path.join(fabricDir,loader+'.jar'),'');
const cores = require('../scripts/server-cores');
require.cache[require.resolve('../scripts/server-cores')].exports = deps => ({
  ...cores(deps), launchArgs:()=>['-jar','server.jar'], availableVersions:async()=>[version], install:async()=>({core:'vanilla'})
});
const {Readable} = require('node:stream');
const {EventEmitter} = require('node:events');
const requests = [];
const jar = Buffer.from('fixture Fabric API');
let compatible = true;
const realRequest = net.request.bind(net);
net.request = ({url}) => {
  if (live && compatible && /^https:\/\/(api|cdn)\.modrinth\.com\//.test(url)) {
    requests.push(url);
    return realRequest({url, redirect:'follow', useSessionCookies:false});
  }
  const req = new EventEmitter();
  req.setHeader = () => {};
  req.end = () => {
    requests.push(url);
    let result = {};
    if (url.includes('gist.githubusercontent.com')) result = {magma_fun:{ip:'play.example.test'}};
    if (url.includes('/project/fabric-api/version')) result = compatible ? [{
      id:'api1',project_id:'fabric-api',version_type:'release',game_versions:[version],loaders:['fabric'],
      files:[{primary:true,url:'https://example.test/api.jar',filename:'fabric-api.jar',
        hashes:{sha512:require('crypto').createHash('sha512').update(jar).digest('hex')}}]
    }] : [];
    if (url.includes('/project/fabric-api') && !url.includes('/version')) result = {slug:'fabric-api',title:'Fabric API'};
    const buf = url.endsWith('/api.jar') ? jar : Buffer.from(JSON.stringify(result));
    const res = Readable.from([buf]);
    res.statusCode=200;
    res.headers={'content-length':String(buf.length)};
    queueMicrotask(()=>req.emit('response',res));
  };
  return req;
};
let launched;
require('../scripts/minecraft-manager').prototype.resolveLaunchJava = ()=>'test-java';
const agent = require('../scripts/ely-agent');
agent.ensureAgent = async()=>path.join(tmp,'agent.jar');
const spawn = require('child_process').spawn;
require('child_process').spawn = (file,args,...rest) => {
  if (file !== 'test-java') return spawn(file,args,...rest);
  launched = Object.assign(new EventEmitter(),{args,stdout:new Readable({read(){}}),stderr:new Readable({read(){}})});
  return launched;
};
require('../scripts/main');
async function check() {
  await app.whenReady();
  const win = BrowserWindow.getAllWindows()[0];
  const js = code => win.webContents.executeJavaScript(code);
  const wait = async (fn,ms=15000) => {
    const end = Date.now()+ms;
    while (Date.now()<end) { if (await fn()) return; await delay(180); }
    throw new Error('Timeout ' + fn);
  };
  const shoot = async name => {
    await delay(850);
    const shot = await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
    fs.writeFileSync(path.join(output,name+'.png'),shot.toPNG());
  };
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await wait(()=>js("window.MGL_UI?.currentView==='home' && !document.querySelector('#splash')"),70000);

  const ipc = (ch,...args)=>js(`MGL_UI.getIpc().invoke(...${JSON.stringify([ch,...args])})`);
  const mc = path.join(tmp,'.minecraft');
  const file = path.join(mc,'servers.dat');
  assert.equal((await ipc('mc:getServers'))[0].name,'Magma Fun');
  assert.equal(await ipc('srv:syncMagmaFun','-'),false);
  assert.equal(await ipc('srv:syncMagmaFun','play.example.test:70000'),false);
  assert.equal(await ipc('srv:syncMagmaFun','play.example.test'),false);
  await ipc('srv:datAdd',{ip:'other.example.test',name:'Other'});
  await ipc('srv:syncMagmaFun','play.example.test:25566');
  const servers = await ipc('mc:getServers');
  assert.equal(servers.length,2);
  assert(servers[0].magma);
  assert.equal(servers[1].name,'Other');
  const icon = fs.readFileSync(file).toString('latin1').match(/iVBORw0KGgo[\w+/=]+/)[0];
  assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(icon,'base64')).getSize(),{width:64,height:64});
  console.log('PASS Gist startup, servers.dat, PNG, placeholder, no duplicates and address change');
  const opts = {name:'Fabric',mc:version,loader:'fabric',loaderVersion:'0.16.14'};
  const pack = await ipc('inst:create',opts);
  assert(pack.ok,pack.error);
  const url = new URL(requests.find(u=>u.includes('fabric-api/version')));
  assert.equal(url.searchParams.get('game_versions'),JSON.stringify([version]));
  assert.equal(url.searchParams.get('loaders'),'["fabric"]');
  const mods = path.join(mc,'instances',pack.instance.id,'mods');
  const api = fs.readdirSync(mods).find(x=>/^fabric-api.*\.jar$/i.test(x));
  assert(api);
  const bytes = fs.readFileSync(path.join(mods,api));
  if (live) { assert.equal(bytes.toString('ascii',0,2),'PK'); console.log('Verified Modrinth download',api,bytes.length); }
  else assert(bytes.equals(jar));
  compatible=false;
  const bad = await ipc('inst:create',{...opts,name:'Bad'});
  assert(!bad.ok && bad.error.includes('Fabric API'));
  assert(!fs.existsSync(path.join(mc,'instances','Bad')));
  assert((await ipc('inst:create',{name:'Plain',mc:version})).ok);
  console.log('PASS Fabric API, version filters, rollback and vanilla');
  const created = await ipc('srv:createManaged',{name:'Тестовый мир',mcVersion:version,authMode:'ely'});
  assert(created.ok,created.error);
  const id=created.entry.id;
  const props=()=>ipc('srv:readProps',id);
  assert.equal((await props()).authMode,'ely');
  assert.equal((await props()).props['online-mode'],'true');
  assert((await ipc('srv:start',id)).ok);
  assert(launched.args.includes('-javaagent:'+path.join(tmp,'agent.jar')+'=ely.by'));
  assert(!(await ipc('srv:writeProps',{id,authMode:'local'})).ok);
  launched.emit('exit',0);
  await js("MGL_UI.reloadData().then(()=>MGL_UI.setView('servers'))");
  await shoot('alpha4-servers');
  await click('[data-act=config]');
  await js("document.querySelector('#srv-auth').value='official';document.querySelector('#srv-auth').dispatchEvent(new Event('change'))");
  assert(await js("!document.querySelector('#srv-auth-note').hidden"));
  await shoot('alpha4-auth');
  await click('#app-modal .modal-ok');
  await wait(async()=>(await props()).authMode==='official');
  assert.equal((await props()).props['online-mode'],'true');
  assert((await ipc('srv:start',id)).ok);
  assert(!launched.args.some(x=>x.startsWith('-javaagent:')));
  launched.emit('exit',0);
  assert(fs.readdirSync(path.join(mc,'mgl','server-backups',id)).some(x=>x.endsWith('.zip')));
  assert((await ipc('srv:writeProps',{id,authMode:'local'})).ok);
  assert.equal((await props()).props['online-mode'],'false');
  await wait(()=>js("!document.querySelector('#app-modal')"));
  await click('#create-server');
  await wait(()=>js("!!document.querySelector('#srv-auth')"));
  await shoot('alpha4-create');
  console.log('PASS server modes, settings UI, automatic backup');
}
setTimeout(()=>app.exit(1),180000).unref();
check().then(()=>app.quit(),err=>{ console.error(err); app.exit(1); });
