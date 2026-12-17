'use strict';
const { app, BrowserWindow, dialog, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-wardrobe-'));
process.env.APPDATA = tmp;
app.setPath('userData', tmp);
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
app.commandLine.appendSwitch('lang','ru');
app.disableHardwareAcceleration();
const output = path.join(__dirname,'..','dist','checks');
fs.mkdirSync(output,{ recursive:true });
const settings = path.join(tmp,'magma-launcher');
fs.mkdirSync(settings);
fs.writeFileSync(path.join(settings,'settings.json'),JSON.stringify({ language:'ru',heroMode:'luni',noSeasonal:true,pluginsEnabled:false,trafficSaver:true,discordPresence:false }));
const version = '1.21.1';
const dir = path.join(tmp,'.minecraft','versions',version);
fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(path.join(dir,version+'.json'),JSON.stringify({id:version,libraries:[]}));
fs.writeFileSync(path.join(dir,version+'.jar'),'');
let dest;
dialog.showSaveDialog = async () => ({ canceled:false,filePath:dest });
app.on('browser-window-created',(_,win) => {
  win.setOpacity(0); win.setSkipTaskbar(true); win.show = () => win.showInactive();
  win.webContents.setBackgroundThrottling(false);
  win.webContents.on('console-message',(_,level,msg) => {
    if (level >= 2 && !msg.includes('ERR_NAME_NOT_RESOLVED')) console.log(msg.slice(0,350));
  });
});
const opened = [];
require('electron').shell.openExternal = async url => { opened.push(url); };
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
  await wait(()=>js("!!document.querySelector('.hero-scene[data-scene=luni]') && !!MglHeroScenes.scenes.luni.face"));
  await js("window.borya=MglHeroScenes.scenes.luni; borya.nextBlink=borya.t+5");
  assert(await js("!!document.querySelector('.hero-play')"));
  await shoot('borya');
  await js("borya.nextBlink=borya.t; MglHeroScenes.tick(7)");
  assert(await js("borya.blink>0"));
  const pointer = (type, atEye) => js(`{
    const el=document.querySelector('.hero'), r=el.querySelector('canvas.hero-scene').getBoundingClientRect();
    const x= r.left + r.width*.67 + (${atEye} ? Math.min(r.width*.32,r.height*1.06,285)*295.5/1080 : 0);
    el.dispatchEvent(new PointerEvent('${type}',{clientX:x,clientY:r.top+r.height*.41,bubbles:true}));
  }`);
  await pointer('pointerdown',false);
  assert.equal(await js('borya.mood'),'idle');
  await pointer('pointerdown',true);
  assert.equal(await js('borya.mood'),'angry');
  await shoot('borya-angry');
  for (const [seconds,mood] of [[21,'sad'],[61,'asleep']]) {
    await js(`borya.lastInput=performance.now()-${seconds*1000}; MglHeroScenes.tick(60)`);
    assert.equal(await js('borya.mood'),mood);
    await shoot('borya-'+mood);
  }
  await pointer('pointermove',true);
  assert.equal(await js('borya.mood'),'surprised');
  // После сна зрачки могут начинать движение у противоположного края.
  assert(await js('borya.tx>0'));
  assert(await js('MglHeroScenes.tick(25); Math.abs(borya.lx-borya.tx)<.01'));
  await js("for(let i=0;i<5;i++)document.querySelector('.hero').click()");
  assert(await js("!!document.querySelector('.hero.game') && MglHeroScenes.scenes.lunigame.playing"));
  await delay(650);
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape'}))");
  await wait(()=>js("!document.querySelector('.hero.game')"));
  console.log('PASS Borya, click, inactivity, wake, pointer tracking and fireflies');
  await js("MGL_UI.setView('settings')");
  await js(`{
    const select = document.querySelector('#hero-mode');
    select.closest('.cz-section.closed')?.querySelector('.cz-head').click();
    select.parentNode.scrollIntoView({block:'center',behavior:'instant'});
  }`);
  assert.equal(await js("document.querySelector('#hero-mode').selectedOptions[0].text"),'Боря (by Роберт До Нила)');
  await shoot('borya-settings');
  await js("MGL_UI.setView('skins')");
  await wait(()=>js("!!document.querySelector('.wd-pick')"));
  await wait(()=>js(`(() => {
    const frame = document.createElement('canvas').getContext('2d');
    frame.drawImage(document.querySelector('.wd-canvas'),0,0,32,32);
    return frame.getImageData(0,0,32,32).data.some((v,i)=>i%4===3 && v>240);
  })()`));
  await shoot('wardrobe');
  assert(await js("!document.querySelector('#wd-open').disabled"));
  await click('[data-catalog*="namemc"]');
  await click('[data-catalog*="planetminecraft"]');
  await wait(()=>opened.length===2);
  assert.deepEqual(opened,['https://ru.namemc.com/minecraft-skins','https://www.planetminecraft.com/skins/']);
  await click('[data-tab=cape]');
  assert(await js("document.querySelector('#wd-catalogs').hidden"));
  await click('[data-tab=skin]');
  const png = fs.readFileSync(path.join(__dirname,'..','assets','images','player.png')).toString('base64');
  await js(`{
    const dataTransfer = new DataTransfer();
    const bytes = Uint8Array.from(atob('${png}'), c=>c.charCodeAt(0));
    dataTransfer.items.add(new File([bytes],'Demo.png',{type:'image/png'}));
    document.querySelector('#wardrobe').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true}));
  }`);
  await wait(()=>js("document.querySelectorAll('.wd-pick').length===2"));
  assert.equal(await js("SkinStore.getActive().name"),'steve');
  await click('.wd-more');
  await click('[data-action=group]');
  await js("document.querySelector('#app-modal input').value='Летние'");
  await click('#app-modal .modal-ok');
  assert.equal(await js("document.querySelectorAll('.wd-pick').length"),1);
  await click('.wd-heart');
  await click('[data-model=slim]');
  assert.equal(await js("SkinStore.getModel(SkinStore.getActive().file)"),'auto');
  await click('#wd-save');
  await js("document.querySelector('#wd-title').value='Летний образ'");
  await click('#app-modal .modal-ok');
  await click('#wd-apply');
  assert.equal(await js("SkinStore.readWardrobe().history[0].model"),'auto');
  await click('[data-tab=history]');
  await click('.wd-pick');
  await click('#wd-apply');
  await click('#wd-open');
  await click('[data-scene=sunset]');
  await js("const pose=document.querySelector('#wd-pose');pose.value='Walking';pose.dispatchEvent(new Event('change'))");
  await delay(2400);
  await click('#wd-pause');
  await shoot('wardrobe-studio');
  for (const format of ['1024x1024','1500x500','1920x1080','1080x1920']) {
    dest = path.join(output,'studio-'+format+'.png');
    if (format === '1500x500') await click('[data-scene=clear]');
    await js(`{const el=document.querySelector('#wd-format');el.value='${format}';el.dispatchEvent(new Event('change'))}`);
    const before = fs.existsSync(dest) ? fs.statSync(dest).mtimeMs : 0;
    await click('#wd-export');
    await wait(()=>fs.existsSync(dest) && fs.statSync(dest).mtimeMs>before && fs.statSync(dest).size>100);
    await delay(250);
    const img = nativeImage.createFromPath(dest);
    const [width,height]=format.split('x').map(Number);
    assert.deepEqual(img.getSize(),{width,height});
    const bitmap = img.toBitmap();
    assert.equal(bitmap[3],format==='1024x1024'?255:0);
    assert(bitmap.some((x,i)=>i%4===3 && x>245));
  }
  await click('#wd-close');
  await js("MGL_UI.setView('home');MGL_UI.setView('skins')");
  await wait(()=>js("!!document.querySelector('.wd-pick')"));
  assert(await js("SkinStore.readWardrobe().looks.length===1 && SkinStore.list()[0].pinned"));
  assert.equal(await js("SkinStore.readWardrobe().collections[0].skin.length"),1);
  assert.equal(await js("document.querySelectorAll('[data-catalog]').length"),2);
  console.log('PASS wardrobe, catalog links, PNG drop, preview, favorites, outfits, history, PNG dimensions and transparency');
}
setTimeout(()=>app.exit(1),180000).unref();
check().then(()=>app.quit(),err=>{ console.error(err); app.exit(1); });
