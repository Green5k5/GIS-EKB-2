// Загружает опубликованный снимок данных с backend до инициализации приложения.
// При открытии старого статического файла без сервера оставляет пустой набор с понятной ошибкой.
var allData = [];
var publicPlotsById = new Map();
var publicOverlays = [];
var publicSite;
var publicBootstrapError = null;

async function loadPublicData() {
  try {
    const response = await fetch('/api/public/bootstrap');
    if (!response.ok) throw new Error(`API: ${response.status}`);
    const payload = await response.json();

    publicSite = payload.site;
    if (publicSite) {
      FILTERS = publicSite.filters;
      document.title = publicSite.texts.siteTitle;
      for (const [key, id] of Object.entries({ welcomeTitle: "welcomeTitle", welcomeIntro: "welcomeIntro", welcomeHelp: "welcomeHelp", tableTitle: "estateTableTitle", assistantTitle: "dataAssistantTitle" })) {
        const element = document.getElementById(id);
        if (element) element.textContent = (key === "welcomeHelp" ? " " : "") + publicSite.texts[key] + (key === "welcomeIntro" ? " " : "");
      }
    }
    const settlementNames = new Map((payload.settlements || []).map(({ id, name }) => [id, name]));
    publicOverlays = (payload.overlays || []).filter(o => o.visible);
    if (typeof vectorLayersData !== 'undefined') {
      vectorLayersData = { fortress: [], rivers: [], streets: [] };
      for (const f of payload.historicalFeatures || []) if (f.visible && vectorLayersData[f.type]) {
        vectorLayersData[f.type].push({ name: f.name, lines: f.geometry.coordinates });
      }
    }
    publicPlotsById = new Map((payload.plots || []).map(plot => [Number(plot.id), plot]));

    allData = (payload.records || []).map(record => ({
      ...record, settlement: settlementNames.get(record.settlementId) || record.settlementId,
    }));
    const summary = document.getElementById('welcomeDataSummary');
    if (summary) summary.textContent = allData.length
      ? `На карте: ${allData.length.toLocaleString('ru-RU')} усадеб. Поселений: ${new Set(allData.map(r => r.settlementId)).size}.`
      : 'Карта готовится к наполнению.';

    if (payload.releaseId) document.documentElement.dataset.releaseId = payload.releaseId;
  } catch (error) {
    publicBootstrapError = error;
    console.error('Не удалось загрузить опубликованные данные:', error);
    const notice = document.createElement('div');
    notice.textContent = 'Не удалось загрузить данные сервера. Проверьте, что backend запущен.';
    notice.style.cssText = 'position:fixed;z-index:99999;top:0;left:0;right:0;padding:10px 16px;background:#8b1e1e;color:#fff;text-align:center;font:14px system-ui';
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => document.body.prepend(notice), { once: true });
    else document.body.prepend(notice);
  }
}
