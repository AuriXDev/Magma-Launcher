'use strict';
(() => {
  const palettes = {
    forest: ['#11253b','#3d777c','#8ecdb2','#285568','#173649','#102634'],
    sunset: ['#342154','#df6883','#ffc975','#864064','#522c55','#291f41'],
    ice: ['#122b58','#538fc7','#b5ebee','#587ca9','#2e4f78','#152f57']
  };

  function backdrop(canvas, background, color, photo) {
    const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (background === 'clear') return;
    if (background === 'photo' && photo) {
      const scale = Math.max(w / photo.width, h / photo.height);
      ctx.drawImage(photo, (w - photo.width * scale) / 2, (h - photo.height * scale) / 2, photo.width * scale, photo.height * scale);
      return;
    }
    const p = palettes[background];
    if (!p) { ctx.fillStyle = color; ctx.fillRect(0, 0, w, h); return; }
    const sky = ctx.createLinearGradient(0, 0, 0, h * .78);
    [0, .72, 1].forEach((stop, i) => sky.addColorStop(stop, p[i]));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    const unit = Math.max(w, h) / 108;
    let seed = 331;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    ctx.fillStyle = '#ffffff66';
    for (let i = 0; i < 75; i++) ctx.fillRect(w * random(), h * random() * .52, unit * .35, unit * .35);
    const size = Math.min(w,h) * .115;
    ctx.fillStyle = '#fff8cf';
    ctx.shadowColor = '#fff5bdaa'; ctx.shadowBlur = size;
    ctx.fillRect(w * .77, h * .18, size, size);
    ctx.shadowBlur = 0;
    for (let layer = 0; layer < 3; layer++) {
      ctx.fillStyle = p[layer + 3];
      const step = w / 96;
      for (let i = 0; i < 96; i++) {
        const edge = Math.abs(i / 48 - 1);
        const ridge = .72 + layer * .103 - edge * (.18 - layer * .03) + Math.sin(i / 6 + layer * 4) * .04;
        const y = Math.floor((ridge + .04 * random()) * 54) / 54 * h;
        ctx.fillRect(i * step, y, step + 1, h - y);
        if (layer && edge > .4 && random() > .8) {
          const u = unit * (layer + 1) * .37;
          ctx.fillRect(i * step, y - u * 9, u, u * 10);
          for (let j = 0; j < 4; j++) ctx.fillRect(i * step - u * j, y - (10 - j * 2) * u, (2 * j + 1) * u, u * 2);
        }
      }
    }
  }
  function image(src) {
    const img = new Image();
    img.src = src;
    return img.decode().then(() => img);
  }

  class Studio {
    constructor(root) {
      this.root = root;
      this.frame = root.querySelector('.wd-frame');
      this.space = root.querySelector('.wd-space');
      this.bg = root.querySelector('.wd-bg');
      this.canvas = root.querySelector('.wd-canvas');
      this.scene = 'forest';
      this.color = '#547d98';
      this.format = [1024,1024];
      this.x = this.y = 0;
      this.outer = true;
      this.showCape = true;
      this.serial = 0;
      this.viewer = new skinview3d.SkinViewer({ canvas: this.canvas, width: 320, height: 400, pixelRatio: 1, preserveDrawingBuffer: true });
      this.reset();
      this.pose('Idle');
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(this.space);
      this.resize();
    }
    reset() {
      const v = this.viewer;
      this.x = this.y = 0;
      v.camera.position.set(-.46, .16, 1);
      v.zoom = .88;
      v.controls.update();
      v.camera.clearViewOffset();
    }
    pose(name) {
      const v = this.viewer;
      v.animation = null;
      const player = v.playerObject;
      player.resetJoints();
      player.rotation.set(0,0,0);
      player.position.set(0,0,0);
      if (name === 'Crouch') {
        player.rotation.x = .47;
        player.position.y = -2;
        player.skin.head.rotation.x = -.47;
        player.skin.leftLeg.rotation.x = player.skin.rightLeg.rotation.x = -.65;
        player.skin.leftArm.rotation.x = player.skin.rightArm.rotation.x = -.28;
      } else if (name !== 'Still') {
        v.animation = new skinview3d[name + 'Animation']();
        v.animation.speed = .75;
      }
      v.render();
    }
    async load(skin, cape, model) {
      const serial = ++this.serial;
      this.ready = false;
      const [texture, cloak] = await Promise.all([image(skin.url), cape && image(cape.url)]);
      if (serial !== this.serial) return;
      const v = this.viewer;
      v.loadSkin(texture, { model: model === 'auto' ? 'auto-detect' : model === 'classic' ? 'default' : 'slim' });
      v.loadCape(cloak || null);
      this.hasCape = !!cloak;
      this.layers();
      this.ready = true;
      if (model === 'auto' && skin.file) SkinStore.setDetected(skin.file, v.playerObject.skin.modelType === 'slim' ? 'slim' : 'classic');
    }
    layers() {
      this.viewer.playerObject.skin.setOuterLayerVisible(this.outer);
      this.viewer.playerObject.cape.visible = this.showCape && !!this.hasCape;
      this.viewer.render();
    }
    size(w, h) {
      this.viewer.setSize(w,h);
      this.viewer.camera.setViewOffset(w,h,-this.x*w/100,-this.y*h/100,w,h);
      this.viewer.render();
    }
    resize() {
      const full = this.root.classList.contains('wd-full');
      let w = this.space.clientWidth, h = this.space.clientHeight;
      if (!w || !h) return;
      if (full) {
        const [a,b] = this.format;
        const k = Math.min(w/a,h/b);
        w = Math.round(a*k); h = Math.round(b*k);
      }
      this.frame.style.width = w + 'px'; this.frame.style.height = h + 'px';
      this.bg.width = w; this.bg.height = h;
      backdrop(this.bg,this.scene,this.color,this.photo);
      this.size(w,h);
    }
    async wallpaper(file) {
      const url = URL.createObjectURL(file);
      try { this.photo = await image(url); this.scene = 'photo'; this.resize(); }
      finally { URL.revokeObjectURL(url); }
    }
    export() {
      if (!this.ready) throw new Error('Дождитесь загрузки модели');
      const [w,h] = this.format;
      const out = document.createElement('canvas');
      out.width = w; out.height = h;
      try {
        this.size(w,h);
        backdrop(out,this.scene,this.color,this.photo);
        out.getContext('2d').drawImage(this.canvas,0,0);
      } finally { this.resize(); }
      return new Promise((ok,fail) => out.toBlob(blob => blob ? ok(blob) : fail(new Error('Ошибка PNG')), 'image/png'));
    }
    dispose() {
      this.serial++;
      this.observer.disconnect();
      this.viewer.dispose();
      this.viewer.renderer.forceContextLoss?.();
    }
  }
  window.MglStudio = Studio;
})();
