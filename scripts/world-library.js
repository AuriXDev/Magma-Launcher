// Public Worlds API, maintained by Miraculixx. Its catalogue contains CurseForge worlds.
const API = 'https://api.miraculixx.de/worlds/curseforge';
const MC_VERSION = /^(?:1\.\d+(?:\.\d+)?|\d{2}\.\d+(?:\.\d+)?)$/;

function normalize(project) {
  const releases = [];
  if (project.allowModDistribution !== false) {
    const files = [...(project.latestFiles || [])].sort((a, b) => b.id - a.id);
    for (const file of files) {
      if (!file.downloadUrl || !/\.zip$/i.test(file.fileName || '')) continue;
      const url = new URL(file.downloadUrl);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.forgecdn.net')) continue;
      for (const mc of file.gameVersions || []) {
        if (MC_VERSION.test(mc) && !releases.some(r => r.mc === mc)) releases.push({ mc, url: url.href });
      }
    }
  }
  const versions = [...new Set([
    ...(project.latestFilesIndexes || []).map(f => f.gameVersion),
    ...(project.latestFiles || []).flatMap(f => f.gameVersions || [])
  ])].filter(v => MC_VERSION.test(v)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return {
    id: 'cf-' + project.id, title: project.name, description: project.summary || '',
    descriptionEn: project.summary || '', author: (project.authors || []).map(a => a.name).join(', '),
    source: 'https://www.curseforge.com/minecraft/worlds/' + encodeURIComponent(project.slug),
    image: project.logo?.thumbnailUrl || project.logo?.url || '', releases, versions
  };
}

module.exports = function createWorldLibrary({ httpsJson }) {
  async function detail(id) {
    if (!/^cf-\d+$/.test(id)) throw new Error('Карта не найдена');
    const data = await httpsJson(API + '/detail/' + id.slice(3));
    if (!data.data?.id || String(data.data.id) !== id.slice(3)) throw new Error('Карта не найдена');
    return normalize(data.data);
  }
  async function search({ query = '', gameVersion = '', offset = 0, limit = 20 } = {}) {
    const size = Math.max(1, Math.min(50, Number(limit) || 20));
    const index = Math.max(0, Math.min(9950, Number(offset) || 0));
    const params = new URLSearchParams({ q: String(query).slice(0, 200), index: String(index),
      limit: String(size), sortBy: 'downloads' });
    if (gameVersion) params.set('filterVersion', gameVersion);
    const data = await httpsJson(API + '/search?' + params);
    if (!Array.isArray(data.data) || !data.pagination) throw new Error('Библиотека миров вернула некорректный ответ');
    return { hits: data.data.map(normalize), total: Math.min(10000, data.pagination.totalCount || 0) };
  }
  return { search, detail };
};
module.exports.normalize = normalize;
