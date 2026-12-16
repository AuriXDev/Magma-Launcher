(() => {
  'use strict';
  const U = window.MGL_UI;
  const { escapeHtml: esc, toast, showModal, getIpc } = U;
  const tabs = { skin: 'Скины', cape: 'Плащи', looks: 'Образы', history: 'История', gallery: 'MineSkin' };
  const stores = { skin: SkinStore, cape: CapeStore };
  const poses = { Idle: 'Ожидание', Still: 'Стойка', Walking: 'Ходьба', Running: 'Бег', Crouch: 'Приседание', Flying: 'Полёт', Wave: 'Приветствие' };
  const sceneNames = { forest: 'Тайга', sunset: 'Закат', ice: 'Лёд', solid: 'Цвет', clear: 'Без фона' };
  const options = obj => Object.entries(obj).map(([id,label]) => `<option value="${id}">${esc(label)}</option>`).join('');
  const select = (id, title, obj) => `<label>${title}<select id="wd-${id}">${options(obj)}</select></label>`;
  const slider = (id, label, min, max, value) => `<label>${label}<input type="range" min="${min}" max="${max}" value="${value}" id="wd-${id}"></label>`;
  const icon = path => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  const camera = icon('M3 6h5l2-3h4l2 3h5v14H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0');
  const heart = icon('M12 21 3 12C-2 5 7 0 12 6 17 0 26 5 21 12Z');
  const turn = icon('M4 11a8 8 0 1 1 1 6M4 4v7h7');
  const pause = icon('M8 5v14 M16 5v14');
  const flip = icon('M2 12c0-6 20-6 20 0s-16 6-19 2m4-2-4 2 2 4');
  const button = (id, label, glyph) => `<button id="wd-${id}" title="${label}" aria-label="${label}">${glyph}</button>`;
  U.views.skins = () => `
    <div class="wardrobe" id="wardrobe">
      <div class="wd-top"><div><div class="page-title">Гардероб</div><div id="wd-scope"></div></div>
        <button class="btn-secondary" id="wd-open">${camera} Студия персонажа</button></div>
      <div class="wd-layout">
        <div class="wd-preview">
          <div class="wd-space"><div class="wd-frame"><canvas class="wd-bg"></canvas><canvas class="wd-canvas"></canvas></div>
            <div class="wd-floating">${button('back','Развернуть',flip)}${button('pause','Пауза',pause)}${button('reset','Сбросить камеру',turn)}</div>
          </div>
          <div class="wd-choice">
            <div class="wd-row"><b id="wd-name" translate="no"></b><small id="wd-used"></small></div>
            <button id="wd-keep" class="btn primary" hidden>В коллекцию</button>
            <div id="wd-model" class="wd-tabs"><button data-model="auto">Авто</button><button data-model="classic">Classic</button><button data-model="slim">Slim</button></div>
            <div class="wd-row"><button class="btn-secondary" id="wd-save">Сохранить образ</button>
              <button class="btn primary" id="wd-apply">Применить</button></div>
          </div>
        </div>
        <div class="wd-library">
          <div class="wd-tabs" id="wd-tabs">${Object.entries(tabs).map(([k,v]) => `<button data-tab="${k}">${v}</button>`).join('')}</div>
          <div class="wd-row wd-search"><input class="input" id="wd-query" placeholder="Поиск по названию">
            ${button('favorites','Избранное',heart)}
            <button id="wd-add" class="btn primary">+ Добавить</button></div>
          <div class="wd-row" id="wd-groups"><select id="wd-group" aria-label="Коллекция"></select>
            <button class="btn-secondary" id="wd-edit">Коллекции</button></div>
          <div id="wd-grid"></div>
        </div>
        <div class="wd-studio">
          <div class="wd-row"><b>Студия персонажа</b><button id="wd-close" title="Закрыть">×</button></div>
          ${select('format','Размер PNG',{'1024x1024':'Аватар · 1024 × 1024','1920x1080':'Обои · 1920 × 1080','1080x1920':'Телефон · 1080 × 1920','1500x500':'Баннер · 1500 × 500'})}
          ${select('pose','Поза',poses)}
          <div class="wd-row"><label><input type="checkbox" id="wd-outer" checked> Второй слой</label><label><input id="wd-cloak" type="checkbox" checked> Плащ</label></div>
          ${slider('light','Освещение',20,200,100)}
          ${slider('zoom','Масштаб',40,350,88)}
          ${slider('x','По горизонтали',-50,50,0)}
          ${slider('y','По вертикали',-90,90,0)}
          <div class="wd-row wd-swatches">${Object.entries(sceneNames).map(([id,label]) => `<button data-scene="${id}" title="${label}" aria-label="${label}"></button>`).join('')}</div>
          <div class="wd-row"><input type="color" id="wd-color" title="Цвет фона" value="#547d98"><button class="btn-secondary" id="wd-photo">Свой фон</button></div>
          <button class="btn primary" id="wd-export">${camera} Сохранить PNG</button>
        </div>
        <input type="file" hidden id="wd-file" multiple accept="image/png,.png">
        <input type="file" hidden id="wd-folder" multiple webkitdirectory>
        <input type="file" hidden id="wd-wallpaper" accept="image/png,image/jpeg,image/webp">
      </div>
    </div>`;

  async function download(blob, name) {
    const ipc = getIpc();
    if (ipc) {
      const r = await ipc.invoke('wardrobe:save', { name, data: new Uint8Array(await blob.arrayBuffer()) });
      if (r.error) throw new Error(r.error);
      if (r.ok) toast('PNG сохранён');
    } else {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    }
  }
  function thumbnail(canvas, src, kind, slim) {
    const img = new Image();
    img.onload = () => {
      const g = canvas.getContext('2d'), k = img.width / 64;
      g.imageSmoothingEnabled = false;
      const piece = (x,y,w,h,a,b) => g.drawImage(img,x*k,y*k,w*k,h*k,a,b,w,h);
      if (kind === 'cape') {
        g.drawImage(img,k,k,10*k,16*k,0,3,16,26);
        return;
      }
      const arm = slim ? 3 : 4, legacy = img.height < img.width;
      piece(8,8,8,8,4,0); piece(40,8,8,8,4,0);
      piece(20,20,8,12,4,8); piece(44,20,arm,12,4-arm,8); piece(4,20,4,12,4,20);
      if (legacy) {
        g.translate(16,0); g.scale(-1,1);
        piece(44,20,arm,12,4-arm,8); piece(4,20,4,12,4,20);
      } else {
        piece(36,52,arm,12,12,8); piece(20,52,4,12,8,20);
        piece(20,36,8,12,4,8); piece(44,36,arm,12,4-arm,8); piece(52,52,arm,12,12,8);
        piece(4,36,4,12,4,20); piece(4,52,4,12,8,20);
      }
    };
    img.src = src;
  }
  let closeView;
  U.bus.on('view:leave', ({name}) => { if (name === 'skins') { closeView?.(); closeView = null; } });
  U.bus.on('view:render', ({name}) => { if (name === 'skins') mount().catch(err => toast(err.message)); });
  async function mount() {
    const root = document.getElementById('wardrobe');
    const $ = id => root.querySelector('#wd-' + id);
    const all = selector => root.querySelectorAll(selector);
    const ipc = getIpc();
    let studio, tab = 'skin', group = '', favorites = false, filesKind = 'skin';
    const scope = () => {
      const ely = U.currentAccount()?.provider === 'ely';
      $('scope').textContent = ely ? 'Ely.by · Примерка и сохранение на устройстве' : 'Локальная коллекция · MGL Skin & Cape';
      $('apply').textContent = ely ? 'Для локальной игры' : 'Применить';
    };
    scope();
    const unsubscribe = U.bus.on('accounts:changed', scope);
    function keydown(e) {
      if (e.key === 'Escape' && root.classList.contains('wd-full')) fullscreen(false);
    }
    closeView = () => { studio?.dispose(); unsubscribe?.(); document.removeEventListener('keydown',keydown); };
    await SkinStore.ensureDefaultSkin();
    if (!root.isConnected) return;
    const data = SkinStore.readWardrobe();
    const persist = () => SkinStore.saveWardrobe(data);
    const items = kind => stores[kind].list();
    const active = () => {
      const skin = SkinStore.getActive()?.file || items('skin')[0]?.file;
      return { skin, cape: CapeStore.getActive()?.file || null, model: SkinStore.getModel(skin) };
    };
    let draft = active();
    const same = (a,b) => a && b && a.skin === b.skin && a.cape === b.cape && a.model === b.model;
    const find = (kind,file) => items(kind).find(x => x.file === file);
    const selected = () => data.collections.find(c => c.id === group);
    try { studio = new MglStudio(root); }
    catch { root.querySelector('.wd-space').textContent = 'Для 3D-просмотра нужен WebGL'; $('open').disabled = true; }
    function preview() {
      const skin = find('skin',draft.skin), cape = find('cape',draft.cape);
      $('name').textContent = skin ? skin.name + (cape ? ' + ' + cape.name : '') : 'Добавьте скин';
      $('used').textContent = same(draft,active()) ? 'Выбрано' : 'Примерка';
      $('apply').disabled = $('save').disabled = !skin;
      all('[data-model]').forEach(b => b.classList.toggle('on', b.dataset.model === draft.model));
      if (studio && skin) studio.load(skin,cape,draft.model).catch(() => toast('Не удалось загрузить текстуру'));
      if (studio && !skin) { studio.serial++; studio.viewer.resetSkin(); studio.viewer.resetCape(); studio.ready = false; }
      render();
    }
    const gallery = { rows: [], after: '', busy: false, error: '' };
    let trying = null;
    async function more() {
      if (gallery.busy || gallery.after === null) return;
      if (!ipc) { gallery.error = 'Доступно в приложении'; gallery.after = null; render(); return; }
      gallery.busy = true; gallery.error = ''; render();
      try {
        const page = await ipc.invoke('mineskin:page', gallery.after);
        if (page.error) throw new Error(page.error);
        gallery.after = page.after;
        const queue = page.skins.filter(x => !gallery.rows.some(row => row.uuid === x.uuid));
        const count = gallery.rows.length;
        gallery.rows.push(...queue);
        while (queue.length && root.isConnected) {
          await Promise.all(queue.splice(0,4).map(async item => {
            const result = await ipc.invoke('mineskin:texture', item);
            if (result.url) item.url = result.url;
            else item.failed = true;
            const card = $('grid').querySelector('[data-uuid="' + item.uuid + '"]');
            if (card && item.url) { thumbnail(card.querySelector('canvas'),item.url,'skin',item.variant === 'slim'); card.disabled = false; }
          }));
        }
        gallery.rows = gallery.rows.filter(x => !x.failed);
        if (gallery.rows.length === count && page.skins.length) gallery.error = 'Не удалось загрузить текстуры';
      } catch (e) { gallery.error = e.message; }
      finally { gallery.busy = false; if (root.isConnected && tab === 'gallery') render(); }
    }
    function galleryGrid() {
      const grid = $('grid'), query = $('query').value.trim().toLowerCase();
      const rows = gallery.rows.filter(x => x.name.toLowerCase().includes(query));
      grid.innerHTML = rows.map(x => `<button class="wd-item wd-pick ${x === trying ? 'chosen' : ''}" data-uuid="${x.uuid}" ${x.url ? '' : 'disabled'}>
        <canvas width="16" height="32"></canvas><span translate="no">${esc(x.name)}</span></button>`).join('') +
        (gallery.error || !rows.length ? `<div class="wd-empty">${esc(gallery.error || (gallery.busy ? 'Загрузка…' : 'Ничего не найдено'))}</div>` : '') +
        (gallery.after !== null ? `<button class="btn-secondary wd-next" ${gallery.busy ? 'disabled' : ''}>${gallery.busy ? 'Загрузка…' : 'Показать ещё'}</button>` : '');
      grid.querySelector('.wd-next')?.addEventListener('click', more);
      grid.querySelectorAll('[data-uuid]').forEach((b,i) => {
        const item = rows[i];
        if (item.url) thumbnail(b.querySelector('canvas'),item.url,'skin',item.variant === 'slim');
        b.onclick = () => {
          trying = item;
          $('name').textContent = item.name;
          $('used').textContent = 'Примерка';
          studio?.load(item,null,item.variant).catch(() => toast('Ошибка PNG'));
          render();
        };
      });
    }
    $('keep').onclick = async () => {
      if (!trying) return;
      const item = trying;
      $('keep').disabled = true;
      try {
        const { entry } = await SkinStore.addFromBase64(item.url.split(',')[1],item.name);
        if (item.variant === 'slim') SkinStore.setModel(entry.file,'slim');
        trying = null; group = ''; imported([entry],'skin');
        toast('Скин добавлен');
      } catch (e) { toast(e.message); }
      finally { $('keep').disabled = false; }
    };
    function render() {
      const raw = !!stores[tab], collection = selected();
      all('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
      $('favorites').classList.toggle('on', favorites);
      $('favorites').hidden = tab === 'history' || tab === 'gallery';
      $('query').placeholder = tab === 'gallery' ? 'Поиск по загруженным скинам' : 'Поиск по названию';
      $('keep').hidden = !trying;
      $('model').hidden = $('apply').parentElement.hidden = !!trying;
      $('groups').hidden = !raw;
      $('add').hidden = !raw;
      if (tab === 'gallery') return galleryGrid();
      $('group').innerHTML = '<option value="">Все коллекции</option>' + data.collections.map(c =>
        `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
      $('group').value = group;
      const query = $('query').value.toLowerCase().trim();
      const skins = new Map(items('skin').map(s => [s.file,s]));
      let rows = raw ? items(tab) : data[tab];
      if (raw && collection) rows = rows.filter(x => collection[tab].includes(x.file));
      rows = rows.filter(x => (!favorites || x.pinned) && (x.name || x.skin || '').toLowerCase().includes(query));
      const grid = $('grid');
      grid.innerHTML = (tab === 'cape' && !query && !favorites && !collection ?
        `<button class="wd-item wd-none ${!draft.cape ? 'chosen' : ''}" data-none><span>∅</span>Без плаща</button>` : '') +
        rows.map((item,i) => {
          const s = raw ? item : skins.get(item.skin);
          const chosen = raw ? draft[tab] === item.file : same(item,draft);
          const title = item.name || (s?.name ?? item.skin);
          const desc = tab === 'history' ? new Date(item.time).toLocaleDateString() : tab === 'looks' ? (item.cape?.slice(0,-4) || 'Без плаща') : '';
          return `<div class="wd-item ${chosen ? 'chosen' : ''}" data-i="${i}">
            <button class="wd-pick" title="${esc(title)}"><canvas width="16" height="32"></canvas><span translate="no">${esc(title)}</span>${desc ? '<small>' + esc(desc) + '</small>' : ''}</button>
            ${tab !== 'history' ? `<button class="wd-heart ${item.pinned ? 'on' : ''}" title="Избранное">${heart}</button>` : ''}
            <button class="wd-more" title="Действия">${U.I.dots}</button>
          </div>`;
        }).join('') +
        (raw && !favorites && !query ? '<button class="wd-item wd-upload"><span>+</span>Добавить</button>' : '');
      if (!grid.children.length) grid.innerHTML = '<div class="wd-empty">' +
        (query ? 'Ничего не найдено' : favorites ? 'Нажмите на сердце, чтобы добавить в избранное' :
          tab === 'looks' ? 'Примерьте скин и нажмите «Сохранить образ»' : 'Здесь появятся применённые образы') + '</div>';
      grid.querySelector('[data-none]')?.addEventListener('click', () => { draft.cape = null; preview(); });
      grid.querySelector('.wd-upload')?.addEventListener('click', add);
      grid.querySelectorAll('[data-i]').forEach(card => {
        const item = rows[card.dataset.i], s = raw ? item : skins.get(item.skin);
        if (s) thumbnail(card.querySelector('canvas'), s.url, raw ? tab : 'skin', item.model === 'slim');
        card.querySelector('.wd-heart')?.addEventListener('click', () => {
          if (raw) stores[tab].togglePin(item.file);
          else { item.pinned = !item.pinned; persist(); }
          render();
        });
        card.querySelector('.wd-pick').onclick = () => {
          if (tab === 'skin') { draft.skin = item.file; draft.model = item.model; }
          else if (tab === 'cape') { draft.cape = item.file; studio?.viewer.playerWrapper.rotation.set(0,Math.PI,0); }
          else {
            if (!s || (item.cape && !find('cape',item.cape))) return toast('Файл образа не найден');
            draft = { skin: item.skin, cape: item.cape, model: item.model };
          }
          preview();
        };
        card.querySelector('.wd-more').onclick = () => manage(item);
      });
    }
    function nameForm(title, value, save) {
      const modal = showModal({ title, okText: 'Сохранить',
        bodyHtml: `<div class="field"><input maxlength="48" type="text" id="wd-title" placeholder="Название" value="${esc(value)}"></div>`,
        onOk: wrap => {
          const name = wrap.querySelector('input').value.trim();
          if (!name) return false;
          try { save(name); persist(); preview(); } catch (err) { toast(err.message); return false; }
        } });
      modal.querySelector('input').select();
    }
    function collectionForm(item) {
      const body = data.collections.map(c => `<div class="wd-row wd-line">
        <label>${item ? `<input type="checkbox" value="${esc(c.id)}" ${c[tab].includes(item.file) ? 'checked' : ''}>` : ''}${esc(c.name)}</label>
        ${item ? '' : `<button class="btn-ghost" data-remove="${esc(c.id)}">Удалить</button>`}</div>`).join('');
      const wrap = showModal({ title: 'Коллекции', okText: 'Сохранить',
        bodyHtml: body + '<div class="field"><input maxlength="48" type="text" placeholder="Новая коллекция"></div>',
        onOk: node => {
          const name = node.querySelector('input[type=text]').value.trim();
          if (name && data.collections.some(c => c.name.toLowerCase() === name.toLowerCase())) { toast('Коллекция уже существует'); return false; }
          if (item) node.querySelectorAll('[type=checkbox]').forEach(cb => {
            const c = data.collections.find(x => x.id === cb.value);
            c[tab] = c[tab].filter(f => f !== item.file);
            if (cb.checked) c[tab].push(item.file);
          });
          if (name) {
            const c = { id: crypto.randomUUID(), name, skin: [], cape: [] };
            if (item) c[tab].push(item.file);
            data.collections.push(c);
            group = c.id;
          }
          persist(); render();
        } });
      wrap.querySelectorAll('[data-remove]').forEach(b => b.onclick = async () => {
        if (!await U.confirmDialog({ title: 'Удалить коллекцию', message: 'Файлы останутся в гардеробе.', okText: 'Удалить', danger: true })) return;
        data.collections = data.collections.filter(c => c.id !== b.dataset.remove);
        if (group === b.dataset.remove) group = '';
        b.parentElement.remove(); persist(); render();
      });
    }
    function relink(file, next) {
      for (const c of data.collections) c[tab] = c[tab].map(f => f === file ? next : f).filter(Boolean);
      for (const key of ['looks','history']) {
        if (!next && tab === 'skin') data[key] = data[key].filter(x => x.skin !== file);
        else for (const x of data[key]) if (x[tab] === file) x[tab] = next;
      }
      if (draft[tab] === file) {
        draft[tab] = next;
        if (!next && tab === 'skin') draft = active();
      }
    }
    function manage(item) {
      const store = stores[tab];
      const actions = store ? { rename:'Переименовать', group:'В коллекцию', download:'Скачать PNG' } :
        tab === 'looks' ? { rename:'Переименовать' } : {};
      actions.remove = 'Удалить';
      const modal = showModal({ title: item.name || item.skin, okText: 'Закрыть', onOk: () => true,
        bodyHtml: `<div class="wd-menu">${Object.entries(actions).map(([key,label]) =>
          `<button class="btn-secondary" data-action="${key}">${label}</button>`).join('')}</div>` });
      modal.querySelector('.modal-cancel').hidden = true;
      modal.querySelectorAll('[data-action]').forEach(b => b.onclick = async () => {
        modal.remove();
        try {
          switch (b.dataset.action) {
            case 'rename': return nameForm('Переименовать', item.name, name => {
              if (store) relink(item.file,store.rename(item.file,name)); else item.name = name;
            });
            case 'group': return collectionForm(item);
            case 'download': return await download(store.isReal
              ? new Blob([window.require('fs').readFileSync(window.require('url').fileURLToPath(item.url))], {type:'image/png'})
              : await (await fetch(item.url)).blob(),item.file);
            case 'remove':
              if (!await U.confirmDialog({ title: 'Удалить', message: store ?
                'Файл будет удалён с диска. Связанные образы и история изменятся.' : 'Удалить запись? Файлы останутся в гардеробе.',
                danger: true, okText: 'Удалить' })) return;
              if (store) {
                store.remove(item.file);
                if (tab === 'skin' && !store.getActive()) store.setActive(items('skin')[0]?.file || null);
                relink(item.file,null); U.updateAvatars();
              } else data[tab] = data[tab].filter(x => x !== item);
              persist(); preview();
          }
        } catch (err) { toast(err.message); }
      });
    }
    function imported(entries,kind) {
      if (!entries.length || !root.isConnected) return;
      const c = selected();
      if (c) { c[kind].push(...entries.map(x => x.file)); persist(); }
      trying = null; tab = kind; favorites = false; $('query').value = '';
      draft[kind] = entries[0].file;
      if (kind === 'skin') draft.model = SkinStore.getModel(draft.skin);
      if (studio) studio.viewer.playerWrapper.rotation.y = kind === 'cape' ? Math.PI : 0;
      preview();
    }
    async function readFiles(list,kind) {
      const entries = [];
      let failed = 0;
      for (const file of list) {
        if (!root.isConnected) return;
        try { entries.push((await stores[kind].addFromFile(file)).entry); }
        catch { failed++; }
      }
      imported(entries,kind);
      toast('Добавлено: ' + entries.length + (failed ? ' · Пропущено: ' + failed : ''));
    }
    function add() {
      const kind = tab, cape = kind === 'cape';
      const sources = cape ? { elyCape:'Ely.by', url:'Ссылка на PNG' } : { ely:'Ely.by', nick:'Minecraft', url:'Ссылка на PNG' };
      const account = U.currentAccount();
      const wrap = showModal({ title: cape ? 'Добавить плащ' : 'Добавить скин', okText: 'Загрузить',
        bodyHtml: `<div class="wd-row wd-import"><button class="btn-secondary" data-file="file">Выбрать PNG</button><button class="btn-secondary" data-file="folder">Из папки</button></div>
          <div class="field"><label class="field-label">Источник</label><select>${options(sources)}</select></div>
          <div class="field"><input type="text" placeholder="Никнейм" value="${esc(account?.provider === 'ely' ? account.name : '')}"></div>
          <div class="field-hint">Текстура сохранится в локальной коллекции.</div>`,
        onOk: async (node,api) => {
          const mode = node.querySelector('select').value;
          const value = node.querySelector('input').value.trim();
          if (!value) return false;
          api.disable();
          try {
            let result;
            if (ipc) result = await ipc.invoke('skin:fetch',{ mode,value });
            else {
              const url = mode === 'url' ? value : (mode === 'nick' ? 'https://mc-heads.net/skin/' :
                'https://skinsystem.ely.by/' + (cape ? 'cloaks/' : 'skins/')) + encodeURIComponent(value);
              const response = await fetch(url);
              if (!response.ok) throw new Error('Текстура не найдена');
              const entry = await stores[kind].addFromBlob(await response.blob(), value);
              imported([entry.entry], kind); return true;
            }
            if (!result?.ok) throw new Error(result?.error || 'Текстура не найдена');
            const { entry } = await stores[kind].addFromBase64(result.data,result.name);
            imported([entry], kind);
          } catch (err) { toast(err.message); return false; }
          finally { api.enable(); }
        } });
      wrap.querySelector('select').onchange = e => {
        const field = wrap.querySelector('input');
        field.value = ''; field.placeholder = e.target.value === 'url' ? 'https://…/skin.png' : 'Никнейм';
      };
      wrap.querySelectorAll('[data-file]').forEach(b => b.onclick = () => { filesKind = kind; wrap.remove(); $(b.dataset.file).click(); });
    }
    $('apply').onclick = () => {
      const old = active();
      if (same(old,draft) && SkinStore.getActive()) return toast('Образ уже выбран');
      if (old.skin && !same(data.history[0],old)) data.history.unshift({ ...old,time:Date.now() });
      data.history = data.history.slice(0,100);
      persist();
      SkinStore.setModel(draft.skin,draft.model);
      SkinStore.setActive(draft.skin);
      CapeStore.setActive(draft.cape);
      U.updateAvatars(); preview();
      toast(U.currentAccount()?.provider === 'ely' ? 'Сохранено для локальной игры. Аккаунт Ely.by не изменён.' : 'Образ применён');
    };
    $('save').onclick = () => nameForm('Сохранить образ', '', name => {
      if (data.looks.some(x => x.name.toLowerCase() === name.toLowerCase())) throw new Error('Образ уже существует');
      data.looks.unshift({ ...draft,name }); showTab('looks');
    });
    function showTab(next) {
      tab = next; favorites = false; $('query').value = '';
      if (studio) studio.viewer.playerWrapper.rotation.y = tab === 'cape' ? Math.PI : 0;
      if (trying) { trying = null; preview(); } else render();
      if (tab === 'gallery' && !gallery.rows.length) more();
    }
    for (const b of all('[data-tab]')) b.onclick = () => showTab(b.dataset.tab);
    for (const b of all('[data-model]')) b.onclick = () => { draft.model = b.dataset.model; preview(); };
    $('favorites').onclick = () => { favorites = !favorites; render(); };
    $('query').oninput = render;
    $('group').onchange = e => { group = e.target.value; render(); };
    $('edit').onclick = () => collectionForm();
    $('add').onclick = add;
    for (const key of ['file','folder']) $(key).onchange = e => {
      const list = [...e.target.files].filter(f => /\.png$/i.test(f.name));
      e.target.value = ''; readFiles(list,filesKind);
    };
    root.ondragover = e => e.preventDefault();
    root.ondrop = e => {
      e.preventDefault();
      readFiles([...e.dataTransfer.files].filter(f => /\.png$/i.test(f.name)),tab === 'cape' ? 'cape' : 'skin');
    };
    preview();
    if (!studio) return;
    const v = studio.viewer;
    function fullscreen(on) {
      root.classList.toggle('wd-full', on);
      studio.resize();
    }
    document.addEventListener('keydown',keydown);
    $('open').onclick = () => fullscreen(true);
    $('close').onclick = () => fullscreen(false);
    $('format').onchange = e => { studio.format = e.target.value.split('x').map(Number); studio.resize(); };
    $('pose').onchange = e => { studio.pose(e.target.value); if (v.animation) v.animation.paused = false; $('pause').classList.remove('on'); };
    $('pause').onclick = () => {
      if (!v.animation) return;
      v.animation.paused = !v.animation.paused;
      $('pause').classList.toggle('on', v.animation.paused);
    };
    $('back').onclick = () => { v.playerWrapper.rotation.y += Math.PI; v.render(); };
    $('reset').onclick = () => {
      v.playerWrapper.rotation.y = 0;
      studio.reset(); $('zoom').value = 88;
      $('x').value = $('y').value = 0;
      studio.resize();
    };
    $('outer').onchange = e => { studio.outer = e.target.checked; studio.layers(); };
    $('cloak').onchange = e => { studio.showCape = e.target.checked; studio.layers(); };
    $('light').oninput = e => { v.globalLight.intensity = .03 * e.target.value; v.cameraLight.intensity = .006 * e.target.value; };
    $('zoom').oninput = e => { v.zoom = e.target.value / 100; };
    v.canvas.addEventListener('wheel', () => {
      $('zoom').value = 1650 / ((v.camera.position.length() - 4.5) * Math.tan(v.fov * Math.PI / 360));
    });
    for (const axis of ['x','y']) $(axis).oninput = e => { studio[axis] = Number(e.target.value); studio.resize(); };
    const swatches = () => all('[data-scene]').forEach(b => b.classList.toggle('on', b.dataset.scene === studio.scene));
    function setScene(name) { studio.scene = name; studio.resize(); swatches(); }
    swatches();
    all('[data-scene]').forEach(b => b.onclick = () => setScene(b.dataset.scene));
    $('color').oninput = e => { studio.color = e.target.value; root.querySelector('[data-scene=solid]').style.background = studio.color; setScene('solid'); };
    $('photo').onclick = () => $('wallpaper').click();
    $('wallpaper').onchange = async e => {
      const file = e.target.files[0]; e.target.value = '';
      if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) return;
      try { await studio.wallpaper(file); swatches(); } catch { toast('Не удалось прочитать изображение'); }
    };
    $('export').onclick = async () => {
      $('export').disabled = true;
      try { await download(await studio.export(), 'MGL-' + $('format').value + '.png'); }
      catch (err) { toast(err.message); }
      finally { $('export').disabled = false; }
    };
  }
})();
