// =====================================================================
// Карта усадеб на собственном движке «Картограф» (js/kartograf/*).
// Подложка — собственные векторные тайлы assets/basemap (данные OSM),
// без внешних сервисов и без Leaflet.
// =====================================================================
let map;
let estateLayer;
let markersGroup;          // совместимость со старым кодом: то же, что estateLayer
let overlayLayers = [];
let historicalOverlaysEnabled = false;
const mapGroupSelection = new Set();

const SOSLOVIE_COLORS = [
  "#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd",
  "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22", "#17becf",
  "#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2"
];

const DEFAULT_COLOR = "#C49A5C";
const SEX_COLORS = {
  "Мужчины": "#497A9B",
  "Женщины": "#B65F68",
  "Не определено": "#817B75"
};

// Пределы перемещения карты — чуть шире покрытия подложки
const MAP_MAX_BOUNDS = [[56.655, 60.24], [56.98, 60.92]];
const BASEMAP_VERSION = "20260927-team-area";

const SETTLEMENT_BOUNDS = {
  "Екатеринбург": [[56.7927911754743, 60.5750235922242], [56.8551170611752, 60.6562421757520]],
  "Нижне-Исетск": [[56.7421477889542, 60.6734656696532], [56.7549395792231, 60.7047743621075]],
  "Уктус": [[56.7765203849077, 60.6388761928545], [56.7856875315059, 60.6663385556073]]
};

const OVERLAY_BASE_PATH = "assets/overlays-lite";
const OVERLAY_VERSION = "20260619-ni-no-mode-1";
const overlayUrl = fileName => (window.KH_INLINE_ASSETS && window.KH_INLINE_ASSETS[fileName]) ||
  `${OVERLAY_BASE_PATH}/${fileName}?v=${OVERLAY_VERSION}`;

const HISTORICAL_OVERLAYS = [
  { url: overlayUrl("ekb-plan-1.webp"), bounds: [[56.8377931146054, 60.5702035731542], [56.8522689721454, 60.6079379255312]] },
  { url: overlayUrl("ekb-plan-2.webp"), bounds: [[56.8396680218251, 60.6026082847361], [56.8551170611752, 60.6395297198479]] },
  { url: overlayUrl("ekb-plan-3.webp"), bounds: [[56.8218774047269, 60.5750235922242], [56.8402751837158, 60.6132545360013]] },
  { url: overlayUrl("ekb-plan-4.webp"), bounds: [[56.8258407106161, 60.6068097453513], [56.8445465369357, 60.6463043603396]] },
  { url: overlayUrl("ekb-plan-5.webp"), bounds: [[56.8087627383191, 60.5798843778145], [56.8260436112885, 60.6185924669467]] },
  { url: overlayUrl("ekb-plan-6.webp"), bounds: [[56.8117186117775, 60.6123612106181], [56.8299963336875, 60.6493399108491]] },
  { url: overlayUrl("ekb-plan-8.webp"), bounds: [[56.7927911754743, 60.6182411553104], [56.8157711510122, 60.6562421757520]] },
  { url: overlayUrl("ni-plan-1.webp"), bounds: [[56.7442144208524, 60.6734656696532], [56.7543139226161, 60.6957519187631]] },
  { url: overlayUrl("ni-plan-2.webp"), bounds: [[56.7464309702041, 60.6826682492235], [56.7540138535890, 60.7047743621075]] },
  { url: overlayUrl("ni-plan-3.webp"), bounds: [[56.7472015644912, 60.6755104796883], [56.7532665336143, 60.6855516477125]] },
  { url: overlayUrl("ni-plan-4.webp"), bounds: [[56.7459709072051, 60.6829023722163], [56.7549395792231, 60.6993132898570]] },
  { url: overlayUrl("ni-plan-5.webp"), bounds: [[56.7456499933395, 60.6920532418001], [56.7494902463049, 60.7032789640166]] },
  { url: overlayUrl("ni-plan-6.webp"), bounds: [[56.7421477889542, 60.6879534783064], [56.7489477047511, 60.7016004049810]] },
  { url: overlayUrl("uktus-plan-2.webp"), bounds: [[56.7800202483807, 60.6491429946757], [56.7845546472531, 60.6555451392860]] },
  { url: overlayUrl("uktus-plan-3.webp"), bounds: [[56.7834411939831, 60.6503580016756], [56.7851184893273, 60.6539975060555]] },
  { url: overlayUrl("uktus-plan-4.webp"), bounds: [[56.7814179562033, 60.6523835454807], [56.7856875315059, 60.6604668952290]] },
  { url: overlayUrl("uktus-plan-5.webp"), bounds: [[56.7804315741802, 60.6586974140737], [56.7837600435609, 60.6663385556073]] },
  { url: overlayUrl("uktus-plan-6.webp"), bounds: [[56.7785904897463, 60.6555498939090], [56.7824954235554, 60.6641415059546]] },
  { url: overlayUrl("uktus-plan-7.webp"), bounds: [[56.7765203849077, 60.6529681496874], [56.7804519934062, 60.6653534687148]] },
  { url: overlayUrl("uktus-plan-8.webp"), bounds: [[56.7767378571737, 60.6388761928545], [56.7812317014816, 60.6509493738894]] },
  { url: overlayUrl("uktus-plan-1.webp"), bounds: [[56.7796392134027, 60.653159060667576], [56.78138896288448, 60.65679496812579]] }
];

let soslovieColorMap = null;

function getSoslovieColor(item) {
  if (!soslovieColorMap) {
    const values = [...new Set(allData.map(d => d.soslovie).filter(Boolean))].sort();
    soslovieColorMap = new Map(values.map((value, index) => [
      value,
      SOSLOVIE_COLORS[index % SOSLOVIE_COLORS.length]
    ]));
  }
  return (item.soslovie && soslovieColorMap.get(item.soslovie)) || DEFAULT_COLOR;
}

function getSexColor(item) {
  return SEX_COLORS[item.sex] || DEFAULT_COLOR;
}

function getEstateColor(item) {
  if (state.sex && state.sex.size) return getSexColor(item);
  if (shouldUseColorCoding()) return getSoslovieColor(item);
  return DEFAULT_COLOR;
}

function shouldUseColorCoding() {
  return Boolean(state.soslovie && state.soslovie.size >= 2);
}

function isMobileViewport() {
  return window.matchMedia("(max-width: 768px)").matches;
}

function currentTheme() {
  return document.body.classList.contains("dark-theme") || localStorage.getItem("theme") === "dark" ? "dark" : "light";
}

function initMap() {
  map = new Kartograf.Map("map", {
    center: [56.82, 60.60],
    zoom: 12,
    minZoom: 10,
    maxZoom: 19,
    maxBounds: MAP_MAX_BOUNDS,
    theme: currentTheme(),
    boxSelect: event => event.ctrlKey || event.metaKey,
    basemap: {
      url: `assets/basemap/basemap.json?v=${BASEMAP_VERSION}`,
      workerUrl: `js/kartograf/tile-worker.js?v=${BASEMAP_VERSION}`,
      // автономный комплект тайлов: карта работает и без сервера (file://)
      offlineUrl: "assets/basemap/offline/",
      // элементы сайта поверх карты, под которые не ставим подписи
      obstacles: "#overlayControl, .theme-toggle.floating, .cross-badge.show, .sources-panel, .map-group-selection:not([hidden])",
      // ?kg=main — принудительно рисовать в основном потоке (для отладки)
      forceMainThread: new URLSearchParams(location.search).get("kg") === "main",
      keepAttribution: true
    }
  });
  map.container.setAttribute("aria-label", "Карта усадеб. Стрелки — перемещение, плюс и минус — масштаб. Ctrl и щелчок или перетаскивание — выделение усадеб");

  const selectionColor = getComputedStyle(map.container).getPropertyValue("--map-selection-color").trim();
  estateLayer = new Kartograf.FeatureLayer({ zIndex: 300, selectedColor: selectionColor, selectedFillColor: selectionColor });
  estateLayer.on("click", e => {
    if (e.selectionModifier) selectMapEstates([e.feature], true);
    else openEstate(e.feature.data, e);
  });
  map.addLayer(estateLayer);
  markersGroup = estateLayer;

  window.map = map;
  window.markersGroup = markersGroup;

  // Тема сайта переключается классом на body — подложка следует за ней
  new MutationObserver(() => map.setTheme(currentTheme()))
    .observe(document.body, { attributes: true, attributeFilter: ["class"] });

  map.on("click", e => {
    if (!e.selectionModifier) closeSelected();
  });
  map.on("boxselect", ({ bounds }) => selectMapEstates(estateLayer.featuresInBox(bounds)));
  document.getElementById("mapGroupSelectionClear").addEventListener("click", () => {
    closeSelected();
    map.container.focus({ preventScroll: true });
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !document.getElementById("page-map").classList.contains("active") ||
        document.getElementById("scanModal")?.classList.contains("open")) return;
    if (!map.cancelBoxSelection() && mapGroupSelection.size) closeSelected();
  }, { capture: true });
  map.on("basemaperror", () => {
    console.warn("Подложка недоступна: нет папки assets/basemap");
  });
}

function syncMapGroupSelection() {
  estateLayer.setSelectedIds(mapGroupSelection);
  document.getElementById("mapGroupSelectionCount").textContent =
    mapGroupSelection.size ? `Выбрано усадеб: ${mapGroupSelection.size.toLocaleString("ru-RU")}` : "";
  document.getElementById("mapGroupSelection").hidden = mapGroupSelection.size === 0;
}

function selectMapEstates(features, toggle = false) {
  if (!features.length) return;
  if (!mapGroupSelection.size) {
    const previous = estateLayer.selectedId;
    closeSelected();
    if (estateLayer.byId.has(previous)) mapGroupSelection.add(previous);
  }
  for (const { id } of features) {
    if (toggle && mapGroupSelection.has(id)) mapGroupSelection.delete(id);
    else mapGroupSelection.add(id);
  }
  if (mapTableSelectedId !== null && !mapGroupSelection.has(mapTableSelectedId)) closeSelected(true);
  syncMapGroupSelection();
  refreshMapTableGroupSelection(true);
}

function clearMapGroupSelection() {
  if (!mapGroupSelection.size) return;
  mapGroupSelection.clear();
  syncMapGroupSelection();
  refreshMapTableGroupSelection();
}

function setMapEstateSelection(id) {
  clearMapGroupSelection();
  estateLayer?.setSelected(id);
}

function initPublishedMapLayers() {
  initOverlay(publicOverlays.map(o => ({...o, url:o.fileUrl})));
  window.initHistoricalLayers();

  const initialSettlement = new URLSearchParams(window.location.search).get("settlement");
  if (initialSettlement && SETTLEMENT_BOUNDS[initialSettlement]) {
    setTimeout(() => flyToSettlement(initialSettlement), 150);
  }
}

function polygonFor(item) {
  if (item.plotId != null && typeof publicPlotsById !== "undefined") {
    const plot = publicPlotsById.get(Number(item.plotId));
    if (plot?.geometry && plot.geometry.coordinates?.[0]) {
      return {
        coords: plot.geometry.coordinates[0],
        rings: plot.geometry.type === 'MultiPolygon' ? plot.geometry.coordinates.flat() : plot.geometry.coordinates,
        clat: plot.focusLat,
        clng: plot.focusLng,
        plotId: plot.id
      };
    }
  }
  return null;
}

// Published geometry is immutable for the lifetime of a bootstrap snapshot.
const estateRings = new WeakMap();
function renderMap(filtered) {
  if (!estateLayer) return;
  const mobile = isMobileViewport();

  const features = [];
  filtered.forEach(item => {
    const color = getEstateColor(item);
    const poly = polygonFor(item);
    if (!poly && (!item.lat || !item.lng)) return;
    if (poly) {
      const geometry = publicPlotsById.get(Number(item.plotId)).geometry;
      let rings = estateRings.get(geometry);
      if (!rings) {
        rings = poly.rings.map(r => r.map(c => [c[1], c[0]]));
        estateRings.set(geometry, rings);
      }
      features.push({
        id: item.id, rings, cacheGeometry: true,
        color, fillOpacity: 0.35, weight: 1.5, opacity: 0.8,
        data: item
      });
    } else {
      // Контура в ГИС-слое нет (сейчас так только у №969): рисуем
      // пунктирный кружок, чтобы его не приняли за точное место участка.
      const minSize = mobile ? 6 : 5;
      features.push({
        id: item.id,
        center: [item.lat, item.lng],
        radius: Math.max(minSize, Math.min(10, Math.sqrt(item.area_sazh || 100) * 0.25)),
        color, fillOpacity: 0.18, weight: mobile ? 2 : 1.5, opacity: 0.95, dashed: true,
        data: item
      });
    }
  });
  estateLayer.setFeatures(features);
  if (mapGroupSelection.size) {
    if (tableState.onlyMarked) {
      syncMapGroupSelection();
      return;
    }
    const previousSize = mapGroupSelection.size;
    for (const id of mapGroupSelection)
      if (!estateLayer.byId.has(id)) mapGroupSelection.delete(id);
    if (mapGroupSelection.size !== previousSize) syncMapGroupSelection();
    return;
  }
  if (estateLayer.selectedId != null && !estateLayer.byId.has(estateLayer.selectedId)) {
    estateLayer.setSelected(null);
    map.closePopup();
  }
}

// Same three archival plans as the map's «Источники» panel.
const estatePlans = {
  ekb: "1810 г. · ГАСО. Ф. 59. Оп. 7. Д. 1122.",
  uktus: "1810 г. · ГАСО. Ф. 59. Оп. 7. Д. 1133.",
  ni: "1809 г. · ГАСО. Ф. 25. Оп. 2. Д. 7603."
};
function estatePlanRows(item) {
  const key = ({ "Екатеринбург": "ekb", "Уктус": "uktus", "Нижне-Исетск": "ni" })[item.settlement] || item.settlementId;
  return [
    ["Улица / часть города", item.street || "Не указана"],
    ["На плане", key === "ekb" ? window.planStreetLabel?.(item.street) : null],
    ["Исторический план", item.planVersion || estatePlans[key]]
  ];
}

function estatePopupHtml(item) {
  const displayNum = formatNum(item.num);
  const fullName = [item.surname, item.name, item.patronymic].filter(Boolean).join(" ");
  let html = `<div class="popup-inner"><div class="popup-title">Усадьба №${esc(displayNum)}</div>`;
  [
    ["Владелец", fullName],
    ["Поселение", item.settlement],
    ...estatePlanRows(item),
    ["Усадебные постройки, назначение участка", item.buildingType],
    ["Сословно-профессиональная принадлежность", item.soslovie],
    ["Семейное положение (для женщин)", item.familyStatus],
    ["Чин", item.rank],
    ["Место приписки", item.registrationPlace],
    ["Место службы", item.servicePlace],
    ["Площадь участка (кв. саж.)", item.area_sazh == null ? "" : String(item.area_sazh)],
    ["Источник", formatArchiveSource(item.source)]
  ].forEach(row => {
    if (row[1]) {
      html += `<div class="popup-row"><span class="popup-lbl">${row[0]}</span><span>${esc(row[1])}</span></div>`;
    }
  });
  if (!polygonFor(item)) {
    html += `<div class="popup-note">Контур участка не оцифрован; точка показывает приблизительное место.</div>`;
  }
  if (item.scanUrl) {
    html += `<div class="popup-row"><span class="popup-lbl"></span><span><a href="#" onclick="openEstateScan(${Number(item.id)}); return false;">Открыть цифровой образ</a></span></div>`;
  }
  return html + "</div>";
}

// Клик/касание по усадьбе: на компьютере — попап у точки,
// на телефоне — карточка в нижней шторке (попап там мешает).
function openEstate(item, e) {
  if (!mapGroupSelection.has(item.id)) setMapEstateSelection(item.id);
  if (!isMobileViewport()) {
    const at = e && e.latlng ? e.latlng : estateAnchor(item);
    map.openPopup(at, estatePopupHtml(item), { className: "custom-popup", maxWidth: 300 });
  }
  if (typeof showSelected === "function") showSelected(item);
}

function estateAnchor(item) {
  const poly = polygonFor(item);
  return poly && poly.clat ? [poly.clat, poly.clng] : [item.lat, item.lng];
}

function flyToSettlement(settlement) {
  const bounds = SETTLEMENT_BOUNDS[settlement];
  if (!map || !bounds) return;
  map.flyToBounds(bounds, {
    duration: 1.2,
    paddingTopLeft: [24 + mapTableInset(), 24],
    paddingBottomRight: [24, isMobileViewport() ? 90 : 24]
  });
}

function initOverlay(overlays) {
  const opacity = document.getElementById("overlayOpacity");
  const initialOpacity = ((opacity && Number(opacity.value)) || 45) / 100;
  // Растры грузятся лениво: только когда слой включён и план попал в кадр
  overlayLayers = overlays.map(item => new Kartograf.ImageOverlay(item.url, item.bounds, {
    rotation: item.rotation,
    crop: item.crop,
    opacity: initialOpacity,
    visible: false,
    zIndex: 100
  }));
  overlayLayers.forEach(layer => map.addLayer(layer));

  const control = document.getElementById("overlayControl");
  if (control) control.style.display = "block";

  const panelToggle = document.getElementById("overlayControlToggle");
  if (control && panelToggle) {
    panelToggle.onclick = function(event) {
      event.stopPropagation();
      const expanded = control.classList.toggle("expanded");
      panelToggle.setAttribute("aria-expanded", String(expanded));
    };
    control.addEventListener("click", event => event.stopPropagation());
    map.on("click", () => {
      control.classList.remove("expanded");
      panelToggle.setAttribute("aria-expanded", "false");
    });
  }

  const toggle = document.getElementById("overlayToggle");
  if (toggle) {
    toggle.checked = false;
    toggle.onchange = function() {
      historicalOverlaysEnabled = this.checked;
      if (opacity) opacity.disabled = !historicalOverlaysEnabled;
      syncHistoricalOverlays();
    };
  }

  if (opacity) {
    opacity.disabled = true;
    opacity.oninput = function() {
      const value = this.value / 100;
      overlayLayers.forEach(layer => layer.setOpacity(value));
    };
  }
}

function syncHistoricalOverlays() {
  overlayLayers.forEach(layer => layer.setVisible(historicalOverlaysEnabled));
}
