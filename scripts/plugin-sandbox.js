'use strict';
// No host functions, handles, user data or module loader enter the guest.
// Values cross the boundary only as bounded JSON strings.
const { getQuickJSSync } = require('quickjs-emscripten');
const bootstrap = `
  'use strict';
  delete globalThis.Date;
  delete globalThis.Intl;
  const cards = [], actions = [];
  const api = Object.freeze({
    card(title, body, buttons = {}) {
      const labels = Object.keys(buttons);
      if (cards.length >= 16 || labels.length > 8) throw Error('Превышен лимит карточек или кнопок');
      cards.push({ title, body, buttons: labels.map(label => {
        const id = actions.push(buttons[label]) - 1;
        return { label, id };
      }) });
    }
  });
  function render(action) {
    if (action !== undefined) actions[action]();
    return JSON.stringify(cards.map(c => ({title:c.title, buttons:c.buttons,
      text:typeof c.body === 'function' ? c.body() : c.body})));
  }
`;

function createSandbox(scripts) {
  if (!scripts.length) throw new Error('Добавьте main.js с api.card. Внешние стили не поддерживаются.');
  const vm = getQuickJSSync().newContext();
  vm.runtime.setMemoryLimit(8 * 1024 * 1024);
  vm.runtime.setMaxStackSize(256 * 1024);
  function evaluate(source) {
    const deadline = performance.now() + 150;
    vm.runtime.setInterruptHandler(() => performance.now() > deadline);
    const result = vm.evalCode(source, 'plugin.js', { type: 'global' });
    if (result.error) {
      result.error.dispose();
      throw new Error('Ошибка изолированного плагина. Проверьте API и лимиты выполнения.');
    }
    try {
      if (vm.typeof(result.value) !== 'string') throw new Error('Неверное содержимое карточки');
      const text = vm.getString(result.value);
      if (text.length > 65536) throw new Error('Слишком много текста в плагине');
      const cards = JSON.parse(text);
      if (!Array.isArray(cards) || !cards.length || cards.length > 16 ||
          cards.some(c => typeof c.title !== 'string' || typeof c.text !== 'string' ||
            !Array.isArray(c.buttons) || c.buttons.length > 8 ||
            c.buttons.some(b => typeof b.label !== 'string' || !Number.isInteger(b.id) || b.id < 0 || b.id >= 128)))
        throw new Error('Плагин должен создать карточку через api.card');
      return cards;
    } finally { result.value.dispose(); }
  }
  try {
    const source = scripts.map(code => `
      (() => {
        const module = { exports: {} }, exports = module.exports;
        ${code}
        const activatePlugin = typeof module.exports === 'function' ? module.exports : module.exports.activate;
        if (activatePlugin) activatePlugin(api);
      })();
    `).join('\n');
    return {
      cards: evaluate(bootstrap + source + '\nrender()'),
      click(index) {
        if (!Number.isInteger(index) || index < 0 || index >= 128) throw new Error('Неизвестная кнопка');
        this.cards = evaluate('render(' + index + ')');
      },
      dispose() { vm.dispose(); }
    };
  } catch (err) { vm.dispose(); throw err; }
}
module.exports = { createSandbox };
