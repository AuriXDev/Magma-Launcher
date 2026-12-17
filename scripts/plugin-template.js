'use strict';
exports.files = (id, name) => ({
  'plugin.json': JSON.stringify({ id, name, version: '1.0.0', main: 'main.js', description: 'Калькулятор портала в Нижний мир' }, null, 2),
  'main.js': `module.exports.activate = api => {
  let blocks = 128;
  api.card('Портал в Нижний мир', () =>
    'Обычный мир: ' + blocks + ' блоков\\nНижний мир: ' + (blocks / 8) + ' блоков', {
      '−64': () => { blocks = Math.max(0, blocks - 64); },
      '+64': () => { blocks += 64; },
      'Сбросить': () => { blocks = 128; }
    });
};
`
});
