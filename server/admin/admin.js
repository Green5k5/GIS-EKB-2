import { createTools, planControls, bindQuickMenu, shiftBounds } from "./editor-tools.js?v=studio-7";
import { fileKind, ignoredReason } from "./import-policy.js";
import { createSiteEditor } from "./site-editor.js?v=studio-6";
import { createEstatePreview, createImportTable } from "./editor-table.js?v=studio-6";
import { escapeHtml as esc } from "./editor-dom.js?v=studio-6";
("use strict");
const $ = (id) => document.getElementById(id);
const HISTORY_ICON = '<svg class="admin-icon" width="22" height="22" aria-hidden="true" focusable="false"><use href="/assets/admin-icons.svg?v=1#history" width="100%" height="100%"></use></svg>';
const ROOT = "/api/admin/workspace";
// Legacy plans have paths relative to the site root, not to /admin/.
const planImageUrl = (fileUrl) => new URL(fileUrl, location.origin + "/").href;
const renderedViews = new Set();
let plotsById = new Map(), overviewRequest, editorRequest, fitMapOnOpen = false;
let csrf = "",
  data = null,
  map = null,
  estates = null,
  planLayers = [],
  historicalLayer = null,
  plansOn = false,
  view = "map",
  selected = null,
  editing = null,
  dirty = false,
  issuesOnly = false,
  tool = null,
  drawPoints = [],
  vertices = null,
  reviewMap = null,
  reviewFeatures = null,
  reviewPlans = [],
  files = [],
  batchId = null,
  pollTimer = null,
  overlayDraft = null,
  overlayPreview = null;
let ignoredFiles = [],
  uploading = false,
  reviewResult = null,
  reviewGrid,
  reviewChangesRequest = 0,
  planSelection = new Set();
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
function adminTheme() {
  return document.documentElement.dataset.theme || (systemTheme.matches ? 'dark' : 'light');
}
function refreshAdminTheme() {
  const theme = adminTheme();
  const dark = theme === 'dark';
  const icon = dark
    ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
    : '<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>';
  for (const button of document.querySelectorAll('.admin-theme')) {
    button.title = dark ? 'Включить светлую тему' : 'Включить тёмную тему';
    button.setAttribute('aria-pressed', String(dark));
    button.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">${icon}</svg>`;
  }
  map?.setTheme(theme);
  reviewMap?.setTheme(theme);
  historicalLayer?.setTheme(dark);
}
for (const button of document.querySelectorAll('.admin-theme')) {
  button.onclick = () => {
    const theme = adminTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('ekb.admin.theme', theme); } catch {}
    refreshAdminTheme();
  };
}
systemTheme.addEventListener('change', refreshAdminTheme);
refreshAdminTheme();
function toast(message, error = false) {
  $("toast").textContent = message;
  $("toast").className = "toast" + (error ? " error" : "");
  $("toast").hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(
    () => ($("toast").hidden = true),
    error ? 9000 : 4500,
  );
}
async function api(route, opts = {}) {
  const headers = {
    ...(opts.body && !opts.raw ? { "Content-Type": "application/json" } : {}),
    ...(opts.headers || {}),
  };
  if (["POST", "PATCH", "DELETE"].includes(opts.method))
    headers["X-CSRF-Token"] = csrf;
  const response = await fetch(
    route.startsWith("/api/") ? route : ROOT + route,
    { ...opts, headers },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(result.error || "Не удалось связаться с сервером.");
  return result;
}
const action = (fn) => async (event) => {
  const button = event?.currentTarget;
  try {
    if (button) button.disabled = true;
    await fn(event);
  } catch (e) {
    toast(e.message, true);
  } finally {
    if (button) button.disabled = false;
    if (["uploadFilesButton", "analyzeButton"].includes(button?.id))
      renderFileQueue();
    if (button?.id === "deleteUnselectedPlans") renderReviewPlanList();
  }
};
const confirmDialog = $("confirmDialog");
confirmDialog.querySelectorAll("[data-dialog-cancel]").forEach((button) => {
  button.onclick = () => confirmDialog.close("cancel");
});

async function confirmAction(title, text, label = "Продолжить", note = false, discard = false) {
  confirmDialog.classList.toggle("discard-card",discard);
  $("dialogCancel").textContent = discard ? "Продолжить работу" : "Отмена";
  $("dialogTitle").textContent = title;
  $("dialogText").textContent = text;
  $("dialogAccept").textContent = label;
  $("noteLabel").hidden = !note;
  $("releaseNote").value = "";
  confirmDialog.returnValue = "";
  confirmDialog.showModal();
  if (discard) $("dialogCancel").focus();
  if (note) $("releaseNote").focus();
  return new Promise((resolve) =>
    confirmDialog.addEventListener(
      "close",
      () => resolve(confirmDialog.returnValue === "ok"),
      { once: true },
    ),
  );
}
function confirmDiscard(text) {
  return confirmAction("Отменить правки?", text, "Отменить правки", false, true);
}
async function canLeave() {
  if (!dirty) return true;
  if (!await confirmDiscard("Изменения в открытой карточке не сохранены. Если продолжить, они будут потеряны.")) return false;
  dirty = false;
  return true;
}
async function setView(name) {
  if (view === "editor" && name !== view && !await siteEditor.canLeave()) return false;
  if (name !== view && dirty && !await canLeave()) return false;
  const menu = $("mobileMenu");
  if ($("workspaceNav").classList.contains("expanded")) {
    $("workspaceNav").classList.remove("expanded");
    menu.setAttribute("aria-expanded", "false");
    if (menu.offsetWidth) menu.focus({ preventScroll: true });
  }
  if (name === view && name === "editor") {
    if (!editorRequest) showEditor();
    return true;
  }
  if (view === "map" && name !== "map" && (editing || overlayDraft)) closeInspector();
  if (view === "editor") siteEditor.leave();
  view = name;
  $("publishButton").hidden = name === "import";
  for (const n of ["map", "import", "layers", "history", "editor", "archive"])
    $(n + "View").hidden = n !== name;
  document
    .querySelectorAll("nav [data-view]")
    .forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $("crumb").textContent = {
    map: "Карта и усадьбы",
    import: "Загрузить данные",
    layers: "Старые карты",
    history: "История публикаций",
    archive: "Архив",
    editor: "Редактор данных",
  }[name];
  if (name === "editor") showEditor();
  else renderActiveView();
  if (name === "map") requestAnimationFrame(() => map?.invalidateSize());
  if (name === "import" && reviewMap)
    requestAnimationFrame(() => reviewMap.invalidateSize());
  return true;
}
function createMap(id) {
  return new Kartograf.Map(id, {
    center: [56.82, 60.62],
    zoom: 12,
    minZoom: 9,
    maxZoom: 20,
    theme: adminTheme(),
    basemap: {
      url: "/assets/basemap/basemap.json",
      workerUrl: "/js/kartograf/tile-worker.js",
      forceMainThread: false,
      keepAttribution: true,
    },
  });
}
function rings(g) {
  return g.type === "MultiPolygon" ? g.coordinates.flat() : g.coordinates;
}
function points(g) {
  return rings(g).flat();
}
function bounds(g) {
  const b = new Kartograf.LatLngBounds();
  points(g).forEach((p) => b.extend([p[1], p[0]]));
  return b;
}
function recordGeometry(r) {
  return plotsById.get(Number(r.plotId));
}
function hasLocation(r) {
  return Boolean(
    recordGeometry(r) || (Number.isFinite(r.lat) && Number.isFinite(r.lng)),
  );
}
function feature(r, g) {
  return {
    id: r.id,
    rings: g ? rings(g).map((r) => r.map((p) => [p[1], p[0]])) : null,
    center: [r.lat, r.lng],
    radius: 6,
    color: "#7e975f",
    fillOpacity: 0.32,
    weight: 1.25,
    opacity: 0.9,
    data: r,
  };
}
function needsAttention(r) {
  return !hasLocation(r) || Boolean(r.issues?.length);
}
function renderAttention() {
  const panel = $("attentionPanel");
  panel.hidden = !issuesOnly;
  if (!issuesOnly) return;
  const missing = data.records.filter(r => !hasLocation(r)).length;
  const issues = data.records.filter(r => r.issues?.length).length;
  panel.innerHTML = '<strong>Без места на карте: ' + missing + ' · С замечаниями: ' + issues + '</strong>' +
    (data.warnings || []).map(w => '<div class="attention-warning"><p>' + esc(w.message) +
      '</p><button class="text-button" data-resolve-warning="' + w.id + '">Отметить проверенным</button></div>').join("");
}
$("attentionPanel").onclick = action(async (event) => {
  const warning = event.target.closest("[data-resolve-warning]");
  if (warning) {
    await api("/warnings/" + warning.dataset.resolveWarning, {
      method: "PATCH",
      body: "{}",
    });
    await refresh();
  }
});
const searchText = value => String(value ?? "").toLowerCase().replace(/ё/g, "е").trim();
const searchIndex = new WeakMap();
function filtered() {
  const terms = searchText($("search").value).replace(/№\s+/g,"№").split(/\s+/).filter(Boolean);
  const city = $("settlement").value;
  return data.records.filter(record => {
    if ((city && record.settlementId !== city) || (issuesOnly && !needsAttention(record))) return false;
    if (!terms.length) return true;
    if (!searchIndex.has(record)) {
      searchIndex.set(record, searchText([record.num,record.surname,record.name,record.patronymic,
        record.street,record.soslovie,record.buildingType,record.source,record.notes].join(" ")));
    }
    return terms.every(term => term.startsWith("№") ? searchText(record.num) === term.slice(1) : searchIndex.get(record).includes(term));
  });
}
let listRows = [], listOffset = 0;
const mapFeatures = new WeakMap();
function appendRecords() {
  const list = $("recordList");
  const next = listRows.slice(listOffset, listOffset + 100);
  if (!next.length) return;
  listOffset += next.length;
  list.insertAdjacentHTML("beforeend", next.map(r => {
    const owner = [r.surname, r.name, r.patronymic].filter(Boolean).join(" ");
    const city = data.settlements.find(s => s.id === r.settlementId)?.name;
    const hint = issuesOnly
      ? r.issues?.map(issue=>issue.message).join(" ") || "Укажите место на карте"
      : r.soslovie || "";
    return '<button class="record-item ' + (r.id === selected ? "active" : "") + '" data-record="' + r.id +
      '"><span class="estate-number">' + esc(r.num) + '</span><span><strong>' +
      esc(owner || "Владелец не указан") + '</strong><small>' + esc([city,r.street].filter(Boolean).join(" · ")) +
      '<br>' + esc(hint) + '</small></span>' + (needsAttention(r) ? '<span class="issue-dot" title="Требует проверки">!</span>' : "") + '</button>';
  }).join(""));
}
$("recordList").addEventListener("scroll", event => {
  const list=event.currentTarget;
  if(list.scrollTop+list.clientHeight+350 >= list.scrollHeight) appendRecords();
}, {passive:true});
let lastListMode;
function renderRecords() {
  if (!data) return;
  clearTimeout(searchDelay);
  const rows = filtered(), list = $("recordList");
  $("listCount").textContent = rows.length;
  if (lastListMode !== issuesOnly || listRows.length !== rows.length || rows.some((r,i) => listRows[i] !== r) || !rows.length) {
    listRows = rows;
    lastListMode = issuesOnly;
    listOffset = 0;
    list.replaceChildren();
    list.scrollTop = 0;
    appendRecords();
    if (!rows.length) list.innerHTML = '<div class="empty-list">' +
      (data.records.length ? "По вашему запросу ничего не найдено." : "В коллекции пока нет усадеб.") + "</div>";
  } else {
    list.querySelector(".active")?.classList.remove("active");
    list.querySelector('[data-record="' + selected + '"]')?.classList.add("active");
  }
  estates.setFeatures(rows.filter(hasLocation).map(r => {
    if (!mapFeatures.has(r)) mapFeatures.set(r, { ...feature(r, recordGeometry(r)), cacheGeometry: true });
    return mapFeatures.get(r);
  }));
  estates.setSelected(selected);
  $("issuesFilter").classList.toggle("active", issuesOnly);
  renderAttention();
}
function fit() {
  const b = estates.getBounds();
  if (b.isValid())
    map.fitBounds(b, { padding: [65, 65], maxZoom: 16, animate: false });
}
function renderHistoricalFeatures() {
  if (historicalLayer) map.removeLayer(historicalLayer);
  const source = { fortress: [], rivers: [], streets: [] };
  for (const f of data.historicalFeatures || []) {
    if (f.visible && source[f.type]) source[f.type].push({ name: f.name, lines: f.geometry.coordinates });
  }
  historicalLayer = window.createHistoricalLayer(source);
  historicalLayer.setTheme(adminTheme() === 'dark');
  historicalLayer.setPlanMode(plansOn);
  map.addLayer(historicalLayer);
}
function renderPlans() {
  planLayers.forEach((l) => map.removeLayer(l));
  planLayers = data.overlays
    .filter((o) => o.visible && o.id !== overlayDraft?.id)
    .map(
      (o) =>
        new Kartograf.ImageOverlay(planImageUrl(o.fileUrl), o.bounds, {
          opacity: o.opacity,
          visible: plansOn,
          rotation: o.rotation,
          crop: o.crop,
          zIndex: 100,
        }),
    );
  planLayers.forEach((l) => map.addLayer(l));
  $("togglePlans").classList.toggle("active", plansOn);
}
function imageDownloadUrl(o) {
  return (
    ROOT +
    "/image.png?" +
    new URLSearchParams({ fileUrl: o.fileUrl, name: o.name || "План" })
  );
}
let replacementTarget = null,
  replacingImage = false;
function openImageReplacement(o, staged = false) {
  replacementTarget = { plan: o, staged };
  $("downloadCurrentImage").href = imageDownloadUrl(o);
  $("imageReplacementStatus").textContent = staged
    ? "Замена сохранится в подготовленном наборе. На сайте план обновится после добавления и публикации."
    : "После замены проверьте результат на карте и нажмите «Сохранить размещение».";
  const seen = new Set([o.fileUrl]);
  const images = [
    ...(data?.overlays || []),
    ...(reviewResult?.overlays || []),
  ].filter((p) => {
    if (seen.has(p.fileUrl)) return false;
    seen.add(p.fileUrl);
    return true;
  });
  $("imageLibrary").innerHTML = images.length
    ? images
        .map(
          (p, i) =>
            `<button class="image-choice" data-image-choice="${i}"><img src="${esc(planImageUrl(p.fileUrl))}" alt="" loading="lazy"><span>${esc(p.name)}</span></button>`,
        )
        .join("")
    : '<p class="muted">Других изображений пока нет. Загрузите файл с компьютера.</p>';
  $("imageLibrary").onclick = action(async (e) => {
    const button = e.target.closest("[data-image-choice]");
    if (!button || replacingImage) return;
    await replacePlanImage(
      images[Number(button.dataset.imageChoice)].fileUrl,
      true,
    );
  });
  $("imageDialog").showModal();
}
async function replacePlanImage(fileUrl, copy = false) {
  const target = replacementTarget;
  if (!target || replacingImage) return;
  replacingImage = true;
  $("uploadReplacement").disabled = true;
  $("closeImageDialog").disabled = true;
  $("imageReplacementStatus").textContent = "Сохраняем изображение…";
  try {
    if (target.staged) {
      const response = await api(
        `/batches/${batchId}/plans/${target.plan.sourceFileId}/image`,
        {
          method: "PATCH",
          body: JSON.stringify({ fileUrl }),
        },
      );
      reviewResult = response.result;
      renderReviewPlanList();
      renderReviewPlanMap(target.plan.sourceFileId);
    } else {
      if (copy)
        fileUrl = (
          await api("/images/copy", {
            method: "POST",
            body: JSON.stringify({ fileUrl }),
          })
        ).fileUrl;
      planSession.remember();
      overlayDraft.fileUrl = fileUrl;
      dirty = true;
      $("downloadOverlayImage").href = imageDownloadUrl(overlayDraft);
      previewOverlay();
    }
    $("imageDialog").close();
    toast(
      "Изображение заменено. Размещение сохранено." +
        (target.staged ? "" : " Нажмите «Сохранить размещение»."),
    );
  } catch (error) {
    $("imageReplacementStatus").textContent =
      "Не удалось заменить: " + error.message;
    throw error;
  } finally {
    replacingImage = false;
    $("uploadReplacement").disabled = false;
    $("closeImageDialog").disabled = false;
  }
}
$("closeImageDialog").onclick = () => $("imageDialog").close();
$("imageDialog").addEventListener("cancel", (e) => {
  if (replacingImage) e.preventDefault();
});
$("uploadReplacement").onclick = () => $("replacementInput").click();
$("replacementInput").onchange = action(async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  $("uploadReplacement").disabled = true;
  $("closeImageDialog").disabled = true;
  $("imageReplacementStatus").textContent = "Загружаем изображение…";
  try {
    const image = await api("/image", {
      method: "POST",
      body: file,
      raw: true,
    });
    await replacePlanImage(image.fileUrl);
  } finally {
    $("uploadReplacement").disabled = false;
    $("closeImageDialog").disabled = false;
  }
});
function renderLayers() {
  const term = $("planSearch").value.trim().toLowerCase();
  const mode = $("planFilter").value;
  const plans = data.overlays.filter(o => {
    const city = data.settlements.find(s=>s.id===o.settlementId)?.name || "Общая карта";
    return (!mode || Boolean(o.visible) === (mode === "yes")) && (o.name+" "+city).toLowerCase().includes(term);
  });
  $("planCount").textContent = "Планов: " + plans.length + " из " + data.overlays.length;
  $("layerGrid").innerHTML = plans.length
    ? plans
        .map(
          (o) =>
            `<article class="layer-card"><button class="layer-thumbnail" data-layer="${o.id}" aria-label="Настроить план ${esc(o.name)}"><img src="${esc(planImageUrl(o.fileUrl))}" alt="${esc(o.name)}" loading="lazy"></button><div class="layer-card-body"><h3>${esc(o.name)}</h3><p>${esc(data.settlements.find((s) => s.id === o.settlementId)?.name || "Общая карта")} · Непрозрачность ${Math.round(o.opacity * 100)}%</p><div class="layer-buttons"><label><input data-layer-toggle="${o.id}" type="checkbox" ${o.visible ? "checked" : ""}> Показывать</label><button class="secondary" data-layer="${o.id}">Настроить ↗</button></div><div class="plan-links"><a href="${esc(imageDownloadUrl(o))}" download>Скачать PNG</a><button data-archive-plan="${o.id}">В архив</button></div></div></article>`,
        )
        .join("")
    : data.overlays.length ? '<div class="empty-list">Нет подходящих планов</div>' : '<div class="empty-list">Старых карт пока нет.<br>Загрузите GeoTIFF вместе с папкой или добавьте изображение.</div>';
}
function renderHistory() {
  $("releaseList").innerHTML =
    data.releases
      .map(
        (r, i) =>
          `<article class="release-card"><span class="release-icon" aria-hidden="true">${HISTORY_ICON}</span><div><h3>${esc(r.note || "Публикация карты")} ${i === 0 ? '<span class="badge">На сайте</span>' : ""}</h3><p>Версия №${r.id} · ${esc(new Date(r.createdAt.replace(" ", "T") + "Z").toLocaleString("ru-RU"))}</p></div><button class="secondary" data-compare="${r.id}">Сравнить с черновиком</button><button class="text-button" data-restore="${r.id}">В черновик</button></article>`,
      )
      .join("") ||
    '<div class="empty-list">Здесь появится первая опубликованная версия.</div>';
}
function renderActiveView() {
  if (!data || renderedViews.has(view)) return;
  if (view === "map") {
    renderRecords();
    renderPlans();
    renderHistoricalFeatures();
    if (fitMapOnOpen) {
      map.invalidateSize();
      fit();
      fitMapOnOpen = false;
    }
  } else if (view === "layers") {
    renderLayers();
  } else if (view === "archive") {
    studio.archive();
  } else if (view === "history") {
    renderHistory();
  }
  renderedViews.add(view);
}
function getEditorSnapshot() {
  if (!editorRequest) {
    const request = Promise.resolve(overviewRequest).catch(() => {}).then(() => api("?view=editor"));
    editorRequest = request;
    request.catch(() => { if (editorRequest === request) editorRequest = undefined; });
  }
  return editorRequest;
}
let reviewRequested = false;
async function reviewData() {
  if (view === "editor") return siteEditor.showChanges();
  reviewRequested = true;
  if (!await setView("editor")) reviewRequested = false;
}
$("reviewData").onclick = reviewData;
async function showEditor({ preserveView = false } = {}) {
  const changesOnly = reviewRequested;
  reviewRequested = false;
  siteEditor.waitForData();
  const request = getEditorSnapshot();
  try {
    const snapshot = await request;
    if (view === "editor" && editorRequest === request) siteEditor.load(snapshot, { preserveView, changesOnly });
  } catch (error) {
    if (view === "editor" && !editorRequest) siteEditor.waitForData(error.message);
  }
}
async function refresh({ fitMap = false, refreshEditor = true } = {}) {
  const request = api("?view=overview");
  overviewRequest = request;
  editorRequest = undefined;
  const overview = await request;
  if (overviewRequest !== request) return;
  data = overview;
  plotsById = new Map(data.plots.map(plot => [Number(plot.id), plot.geometry]));
  renderedViews.clear();
  fitMapOnOpen ||= fitMap;
  $("recordCount").textContent = $("navCount").textContent =
    data.records.length;
  $("plotCount").textContent = data.records.filter((r) =>
    recordGeometry(r),
  ).length;
  $("issueCount").textContent =
    data.records.filter(needsAttention).length + (data.warnings?.length || 0);
  $("layerCount").textContent = $("navLayers").textContent =
    data.overlays.length;
  const sid = $("settlement").value;
  $("settlement").innerHTML =
    '<option value="">Все поселения</option>' +
    data.settlements
      .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
      .join("");
  $("settlement").value = sid;
  $("emptyMap").hidden = !!data.records.length || !!data.overlays.length;
  $("footerVersion").textContent = data.releases[0]
    ? "Опубликована версия №" + data.releases[0].id
    : "Ещё не опубликовано";
  $("publishState").textContent = data.hasChanges
    ? "● Есть изменения для публикации"
    : "● Всё опубликовано";
  renderActiveView();
  if (view === "editor" && refreshEditor) await showEditor({ preserveView: true });
}
async function boot() {
  const session = await api("/api/admin/session");
  if (!session.authenticated) return;
  csrf =
    document.cookie
      .split("; ")
      .find((c) => c.startsWith("gis_csrf="))
      ?.split("=")[1] || "";
  $("login").hidden = true;
  $("app").style.visibility = "hidden";
  $("app").hidden = false;
  if (!map) {
    map = createMap("adminMap");
    estates = new Kartograf.FeatureLayer({
      zIndex: 300,
      selectedColor: "#315d42",
    });
    map.addLayer(estates);
    bindQuickMenu({map, estates, toast, openRecord, getData:()=>data, enabled:()=>!tool && !overlayDraft,
      async addAt(point) {
        if (!data.settlements.length) return $("newRecord").click();
        if (dirty && !await canLeave()) return;
        openRecord(null);
        startTool("point");
        mapClick(point);
        $("recordForm").elements.num.focus();
      },
      similar: record => openRecord(null,record),
      archive: archiveEstate
    });
    estates.on("click", (e) => {
      if (!tool && !overlayDraft) openRecord(e.feature.data.id);
    });
    map.on("click", (e) => mapClick(e.latlng));
    map.on("move zoom", positionVertices);
    vertices = document.createElement("div");
    vertices.id = "vertexPane";
    $("adminMap").append(vertices);
    new ResizeObserver(() => {
      map.invalidateSize();
      positionVertices();
    }).observe($("adminMap"));
  }
  try {
    await refresh({ fitMap: true });
    await resumeImport();
  } finally {
    $("app").style.visibility = "";
  }
}
function field(k, label, value = "", opts = {}) {
  return `<label>${EstateTable.labels.get(k) || label}${
    opts.options
      ? `<input name="${k}" value="${esc(value)}" list="values-${k}"><datalist id="values-${k}">${[
          ...new Set(data.records.map((r) => r[k]).filter(Boolean)),
        ]
          .sort()
          .map((v) => `<option value="${esc(v)}">`)
          .join("")}</datalist>`
      : `<input name="${k}" value="${esc(value)}" ${opts.type ? `type="${opts.type}" step="any"` : ""}>`
  }</label>`;
}
let planSession;
function endPlan() {
  planSession?.dispose();
  planSession = null;
  overlayDraft = null;
  if (overlayPreview) { map.removeLayer(overlayPreview); overlayPreview = null; renderPlans(); }
}
async function closeInspector() {
  if (dirty && !await canLeave()) return;
  selected = null;
  editing = null;
  endPlan();
  stopTool();
  $("inspector").hidden = true;
  $("emptyMap").hidden = !!data.records.length || !!data.overlays.length;
  renderRecords();
  map.invalidateSize();
}
function attributeInputs(r) {
  function input(key) {
    const value = EstateTable.nestedValue(r,key);
    if (key === "nobility" && ["",true,false,"true","false"].includes(value)) {
      return '<label>Дворянское достоинство<select name="nobility">' +
        [["","—"],["true","Да"],["false","Нет"]].map(([v,label])=>
          `<option value="${v}" ${String(value)===v?"selected":""}>${label}</option>`).join("") + "</select></label>";
    }
    return field(key, EstateTable.labels.get(key), value);
  }
  return [
    ["Супруг",["spouseSurname","spouseName","spousePatronymic"]],
    ["Дворянство и служба",["nobility","rankClass","serviceStatus","awards"]],
    ["Институция",["institutionType","institutionName"]],
    ["Площадь в аршинах и четвертях",["arshin","quarter"]],
  ].map(([title,keys])=>`<details><summary>${title}</summary><div>${keys.map(input).join("")}</div></details>`).join("");
}
async function openRecord(id, template = null) {
  if (dirty && !await canLeave()) return;
  const r = id
    ? data.records.find((r) => r.id === id)
    : {
        num: "",
        settlementId: template?.settlementId || $("settlement").value || data.settlements[0]?.id,
        street: template?.street, buildingType: template?.buildingType, source: template?.source,
        extra: {},
      };
  if (!r) return;
  if (id && !filtered().some((item) => item.id === id)) {
    $("search").value = "";
    $("settlement").value = "";
    issuesOnly = false;
  }
  endPlan();
  stopTool();
  selected = r.id || null;
  editing = {
    ...structuredClone(r),
    geometry: recordGeometry(r) ? structuredClone(recordGeometry(r)) : null,
  };
  dirty = false;
  renderRecords();
  $("inspector").hidden = false;
  const basics =
    field("num", "Номер усадьбы", r.num) +
    `<label>Поселение<select name="settlementId">${data.settlements.map((s) => `<option value="${s.id}" ${s.id === r.settlementId ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>`;
  $("inspector").innerHTML =
    `<div class="inspector-head"><div><p class="eyebrow">${r.id ? "ИСТОРИЯ МЕСТА" : "НОВАЯ ИСТОРИЯ"}</p><h2>Усадьба ${esc(r.num || "")}</h2></div><button class="close-button" id="closeInspector" aria-label="Закрыть карточку">×</button></div><form id="recordForm" class="record-form">${r.issues?.length ? `<section id="recordIssues" class="record-issues"><h3>Требует внимания</h3>${r.issues.map((i) => `<p>${esc(i.message)}</p>`).join("")}<button type="button" id="acknowledgeIssues" class="text-button">Отметить сведения проверенными</button></section>` : ""}<div class="two-fields">${basics}</div>${field("surname", "Фамилия владельца", r.surname)}<div class="two-fields">${field("name", "Имя", r.name)}${field("patronymic", "Отчество", r.patronymic)}</div>${field("street", "Улица / район", r.street, { options: true })}<div class="two-fields">${field("buildingType", "Постройка", r.buildingType, { options: true })}${field("area_sazh", "Площадь, саж²", r.area_sazh, { type: "number" })}</div>${field("soslovie", "Сословно-профессиональная группа", r.soslovie, { options: true })}<label>Положение на карте</label><p id="positionNote" class="position-note">${editing.geometry ? "Контур связан с записью." : r.lat != null ? "Указана точка на карте." : "Место пока не указано."}</p><div class="position-actions"><button type="button" class="secondary" id="pickPoint">⌖ Указать место</button><button type="button" class="secondary" id="drawPlot">⬡ Нарисовать контур</button>${editing.geometry ? '<button type="button" class="secondary" id="editPlot">Изменить вершины</button>' : ""}</div><details><summary>Семья и служба</summary><div>${field("sex", "Пол", r.sex, { options: true })}${field("familyStatus", "Семейное положение", r.familyStatus, { options: true })}${field("serviceType", "Род службы", r.serviceType, { options: true })}${field("rank", "Чин", r.rank, { options: true })}${field("position", "Должность / род занятий", r.position, { options: true })}${field("servicePlace", "Место службы", r.servicePlace, { options: true })}${field("registrationPlace", "Место приписки", r.registrationPlace, { options: true })}</div></details><details open><summary>Источники и примечания</summary><div>${field("source", "Архивный источник", r.source)}${field("scanUrl", "Ссылка на скан", r.scanUrl)}${/^https?:\/\//.test(r.scanUrl || "") ? `<a class="source-link" href="${esc(r.scanUrl)}" target="_blank" rel="noopener">Открыть скан источника ↗</a>` : ""}<label>Примечание<textarea name="notes" rows="3">${esc(r.notes)}</textarea></label></div></details>${
      attributeInputs(r)
    }</form><div class="form-actions"><button id="saveRecord" class="primary">Сохранить изменения</button>${r.id ? '<button id="archiveRecord" class="text-button">Убрать усадьбу в архив</button>' : ""}</div>`;
  $("closeInspector").onclick = closeInspector;
  $("recordForm").oninput = () => { dirty = formChanged = true; };
  $("recordForm").elements.num.required = true;
  if (template) {
    dirty = true;
    $("recordForm").elements.num.focus();
    toast("Перенесены поселение, улица, постройка и источник. Укажите новый номер.");
  }
  if (r.id) {
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "secondary";
    copy.textContent = "Создать похожую усадьбу";
    copy.onclick = () => openRecord(null, r);
    $("recordForm").append(copy);
  }
  if ($("acknowledgeIssues"))
    $("acknowledgeIssues").onclick = () => {
      editing.issues = [];
      formChanged = true;
      dirty = true;
      $("recordIssues").innerHTML =
        "<p>Сведения отмечены проверенными. Сохраните карточку.</p>";
    };
  $("recordForm").onsubmit = (e) => {
    e.preventDefault();
    $("saveRecord").click();
  };
  $("saveRecord").onclick = action(saveEditing);
  if (editing.geometry) $("pickPoint").textContent = "Переместить контур";
  $("pickPoint").onclick = () => startTool("point");
  $("drawPlot").onclick = () => startTool("draw");
  if ($("editPlot")) $("editPlot").onclick = () => startTool("vertices");
  if ($("archiveRecord")) $("archiveRecord").onclick = action(() => archiveEstate(r));
  requestAnimationFrame(() => {
    map.invalidateSize();
    if (!editing) return;
    const g = editing.geometry;
    if (g)
      map.fitBounds(bounds(g), {
        padding: [80, 80],
        maxZoom: 18,
        animate: true,
      });
    else if (r.lat != null) map.flyTo([r.lat, r.lng], 17);
  });
}
async function archiveEstate(r) {
  if (selected !== r.id && dirty) return toast("Сначала сохраните или закройте открытую карточку.", true);
  if (!await confirmAction("Убрать усадьбу № " + r.num + " в архив?",
    [r.surname,r.name,r.patronymic].filter(Boolean).join(" ") + " Карточку можно восстановить в архиве." +
      (dirty ? " Несохранённые правки будут потеряны." : ""), "В архив")) return;
  await api("/records/" + r.id, { method: "DELETE" });
  if (selected === r.id) { dirty = false; closeInspector(); }
  await refresh();
  toast("Карточка перемещена в архив.");
}
async function saveEditing() {
  if (tool === "draw") throw new Error("Сначала завершите контур.");
  const f = Object.fromEntries(new FormData($("recordForm")));
  for (const k of ["area_sazh"]) f[k] = f[k] === "" ? null : Number(f[k]);
  const extra = { ...editing.extra };
  for (const [key,label] of Object.entries(EstateTable.legacy)) {
    const value = f[key];
    delete f[key];
    if (value == null || String(EstateTable.nestedValue(editing,key)) === value) continue;
    const stored = Object.keys(extra).find(k=>EstateTable.headerKey(k) === EstateTable.headerKey(label)) || label;
    extra[stored] = key === "nobility" && ["true","false"].includes(value) ? value === "true" : value;
  }
  if (!f.num.trim()) { $("recordForm").elements.num.focus(); throw new Error("Укажите номер усадьбы."); }
  const result = await api("/records" + (editing.id ? "/" + editing.id : ""), {
    method: editing.id ? "PATCH" : "POST",
    body: JSON.stringify({
      ...f,
      extra,
      geometry: editing.geometry,
      issues: editing.issues || [],
      lat: editing.lat ?? null,
      lng: editing.lng ?? null,
    }),
  });
  dirty = false;
  stopTool();
  await refresh();
  openRecord(result.id);
  toast("Изменения сохранены. Можно опубликовать карту.");
}
function hint(text, buttons = "") {
  $("mapHint").innerHTML =
    "<span>" + text + "</span><div>" + buttons + "</div>";
  $("mapHint").hidden = false;
}
let vertexHistory = [], startShape, wasDirty, formChanged;
function stopTool() {
  vertexHistory = [];
  startShape = null;
  tool = null;
  drawPoints = [];
  if (vertices) vertices.innerHTML = "";
  $("mapHint").hidden = true;
  $("adminMap").classList.remove("drawing-map");
  if (estates) estates.interactive = true;
}
function startTool(mode) {
  if (tool) stopTool();
  map.stop();
  tool = mode;
  estates.interactive = false;
  $("adminMap").classList.add("drawing-map");
  if (matchMedia("(max-width: 600px)").matches)
    $("adminMap").parentElement.scrollIntoView({ block: "start" });
  if (mode === "point")
    hint(
      editing.geometry ? "Укажите новый центр контура. Форма сохранится." : "Нажмите на карту в нужном месте.",
      '<button id="cancelTool">Отмена</button>',
    );
  if (mode === "draw") {
    drawPoints = [];
    hint(
      "Отмечайте вершины участка по порядку.",
      '<button id="finishDraw">Готово</button> <button id="undoDraw">Назад</button> <button id="cancelTool">Отмена</button>',
    );
    $("finishDraw").onclick = () => {
      if (new Set(drawPoints.map(p=>p.join(","))).size < 3)
        return toast("Укажите минимум три вершины.", true);
      editing.geometry = {
        type: "Polygon",
        coordinates: [[...drawPoints, drawPoints[0]]],
      };
      dirty = true;
      stopTool();
      previewEditing();
      $("positionNote").textContent = "Новый контур готов. Сохраните изменения.";
      $("pickPoint").textContent = "Переместить контур";
    };
    $("undoDraw").onclick = () => {
      drawPoints.pop();
      drawPreview();
    };
  }
  if (mode === "vertices") {
    startShape = structuredClone(editing.geometry);
    wasDirty = dirty;
    formChanged = false;
    hint(
      "Перетащите вершину. Плюс добавляет точку, правая кнопка удаляет.",
      '<button id="finishVertices">Готово</button><button id="undoVertex" disabled>Назад</button><button id="cancelTool">Отмена</button>',
    );
    $("undoVertex").onclick = () => {
      if (!vertexHistory.length) return;
      editing.geometry = vertexHistory.pop();
      $("undoVertex").disabled = !vertexHistory.length;
      dirty = wasDirty || formChanged || JSON.stringify(startShape)!==JSON.stringify(editing.geometry);
      previewEditing();
      positionVertices();
    };
    $("finishVertices").onclick = () => {
      stopTool();
      previewEditing();
    };
    positionVertices();
  }
  if (mode === "overlay")
    hint(
      "Нажмите там, где должен быть центр изображения.",
      '<button id="cancelTool">Отмена</button>',
    );
  if ($("cancelTool"))
    $("cancelTool").onclick = async () => {
      const changed = mode === "draw" ? drawPoints.length : mode === "vertices" && JSON.stringify(editing.geometry) !== JSON.stringify(startShape);
      if (changed && !await confirmDiscard("Изменения границы в текущем инструменте будут отменены. Остальные поля карточки сохранятся.")) return;
      if (mode === "vertices") {
        editing.geometry = startShape;
        dirty = wasDirty || formChanged;
      }
      stopTool();
      if (mode !== "overlay") previewEditing();
    };
}
function mapClick(ll) {
  if (tool === "point") {
    editing.lat = ll.lat;
    editing.lng = ll.lng;
    dirty = true;
    if (editing.geometry) {
      const current = map.latLngToContainerPoint(bounds(editing.geometry).getCenter());
      const target = map.latLngToContainerPoint(ll);
      for (const ring of rings(editing.geometry)) {
        const moved = shiftBounds(ring.map(([x,y])=>[y,x]), target.x-current.x, target.y-current.y, map.worldSize);
        moved.forEach(([y,x], i) => { ring[i] = [x,y]; });
      }
    }
    stopTool();
    previewEditing();
    $("positionNote").textContent = "Место указано. Сохраните изменения.";
  } else if (tool === "draw") {
    drawPoints.push([ll.lng, ll.lat]);
    drawPreview();
  } else if (tool === "overlay") {
    planSession.remember();
    const b = overlayDraft.bounds,
      p = Kartograf.project(ll.lat, ll.lng),
      sw = Kartograf.project(b[0][0], b[0][1]),
      ne = Kartograf.project(b[1][0], b[1][1]),
      dx = (ne.x - sw.x) / 2,
      dy = (sw.y - ne.y) / 2;
    overlayDraft.bounds = [
      Object.values(Kartograf.unproject(p.x - dx, p.y + dy)),
      Object.values(Kartograf.unproject(p.x + dx, p.y - dy)),
    ];
    dirty = true;
    stopTool();
    previewOverlay();
  }
}
function previewEditing() {
  const r = { ...editing, id: editing.id || -1 };
  estates.setFeatures([
    ...filtered()
      .filter((x) => x.id !== r.id && hasLocation(x))
      .map((x) => feature(x, recordGeometry(x))),
    ...(editing.geometry || editing.lat != null
      ? [feature(r, editing.geometry)]
      : []),
  ]);
  estates.setSelected(r.id);
}
function drawPreview() {
  const g =
    drawPoints.length > 2
      ? { type: "Polygon", coordinates: [[...drawPoints, drawPoints[0]]] }
      : null;
  if (!g) previewEditing();
  if (g) {
    const r = { id: -999 };
    estates.setFeatures([
      ...filtered()
        .filter(hasLocation)
        .map((x) => feature(x, recordGeometry(x))),
      { ...feature(r, g), color: "#315d42" },
    ]);
  }
  drawHandles();
}
function drawHandles() {
  vertices.innerHTML = "";
  drawPoints.forEach((p) => {
    const q = map.latLngToContainerPoint([p[1], p[0]]),
      dot = document.createElement("span");
    dot.className = "vertex-handle";
    dot.style.left = q.x + "px";
    dot.style.top = q.y + "px";
    vertices.append(dot);
  });
}
function rememberShape() {
  vertexHistory.push(structuredClone(editing.geometry));
  if (vertexHistory.length > 50) vertexHistory.shift();
  $("undoVertex").disabled = false;
  dirty = true;
}
function positionVertices() {
  if (tool === "draw") {
    drawHandles();
    return;
  }
  if (tool !== "vertices" || !editing?.geometry) return;
  vertices.innerHTML = "";
  for (const ring of rings(editing.geometry)) {
    ring.slice(0, -1).forEach((p, i) => {
      const q = map.latLngToContainerPoint([p[1], p[0]]),
        dot = document.createElement("span");
      dot.className = "vertex-handle";
      dot.style.left = q.x + "px";
      dot.style.top = q.y + "px";
      dot.setAttribute("role", "button");
      dot.setAttribute("aria-label", "Переместить вершину " + (i + 1));
      const next = ring[i+1];
      const end = map.latLngToContainerPoint([next[1],next[0]]);
      if (Math.hypot(end.x-q.x,end.y-q.y)>40) {
        const plus = document.createElement("button");
        plus.className = "vertex-handle vertex-add";
        plus.textContent = "+";
        plus.title = "Добавить вершину";
        const mid = {x:(q.x+end.x)/2, y:(q.y+end.y)/2};
        plus.style.left = mid.x+"px";
        plus.style.top = mid.y+"px";
        plus.onclick = () => {
          rememberShape();
          const ll = map.containerPointToLatLng(mid);
          ring.splice(i+1, 0, [ll.lng,ll.lat]);
          previewEditing();
          positionVertices();
        };
        vertices.append(plus);
      }
      dot.tabIndex = 0;
      dot.title = "Перетащите вершину. ПКМ или Delete — удалить";
      dot.oncontextmenu = e => {
        e.preventDefault();
        if (ring.length <= 4) return toast("Для контура нужны минимум три вершины.",true);
        rememberShape();
        ring.splice(i,1);
        ring[ring.length-1] = ring[0].slice();
        previewEditing();
        positionVertices();
      };
      dot.onkeydown = e => { if(e.key==="Delete") dot.oncontextmenu(e); };
      dot.onpointerdown = (e) => {
        if (e.button !== 0) return;
        let moved = false;
        e.stopPropagation();
        e.preventDefault();
        dot.setPointerCapture(e.pointerId);
        dot.onpointermove = (ev) => {
          if (!moved) { rememberShape(); moved = true; }
          const rect = $("adminMap").getBoundingClientRect(),
            ll = map.containerPointToLatLng({
              x: ev.clientX - rect.left,
              y: ev.clientY - rect.top,
            });
          ring[i] = [ll.lng, ll.lat];
          if (i === 0) ring[ring.length - 1] = ring[0].slice();
          dirty = true;
          previewEditing();
          const at = map.latLngToContainerPoint([ll.lat, ll.lng]);
          dot.style.left = at.x + "px";
          dot.style.top = at.y + "px";
        };
        dot.onpointercancel = dot.onpointerup = () => {
          dot.onpointermove = null;
          positionVertices();
        };
      };
      vertices.append(dot);
    });
  }
}
function previewOverlay() {
  if (!overlayDraft) return;
  if (overlayPreview?.url === planImageUrl(overlayDraft.fileUrl)) {
    overlayPreview.rotation = overlayDraft.rotation;
    overlayPreview.crop = overlayDraft.crop;
    overlayPreview.opacity = overlayDraft.opacity;
    overlayPreview.setBounds(overlayDraft.bounds);
    planSession?.position();
    return;
  }
  if (overlayPreview) map.removeLayer(overlayPreview);
  overlayPreview = new Kartograf.ImageOverlay(
    planImageUrl(overlayDraft.fileUrl),
    overlayDraft.bounds,
    { ...overlayDraft, visible: true, zIndex: 200 },
  );
  map.addLayer(overlayPreview);
  planSession?.position();
}
async function openOverlay(o) {
  if ((dirty && !await canLeave()) || !await setView("map")) return;
  closeInspector();
  overlayDraft = structuredClone(o);
  renderPlans();
  dirty = false;
  $("emptyMap").hidden = true;
  $("inspector").hidden = false;
  $("inspector").innerHTML =
    `<div class="inspector-head"><div><p class="eyebrow">ИСТОРИЧЕСКИЙ ПЛАН</p><h2>Размещение карты</h2></div><button id="closeInspector" class="close-button">×</button></div><form id="overlayForm" class="record-form">${field("name", "Название", o.name)}<div class="overlay-media-tools"><button type="button" id="replaceOverlayImage" class="secondary">Заменить изображение</button><a id="downloadOverlayImage" class="text-button" href="${esc(imageDownloadUrl(o))}" download>Скачать PNG</a><small>Изображение можно заменить, сохранив его место на карте.</small></div><p class="layer-preview-note">Настройте план на карте. Обрезка скрывает края, сохраняя исходное изображение.</p><button type="button" id="moveOverlay" class="secondary">⌖ Указать центр на карте</button><div class="edit-controls"><button type="button" class="secondary" id="overlaySmaller">− Уменьшить</button><button type="button" class="secondary" id="overlayLarger">＋ Увеличить</button></div><div class="overlay-sliders"><label>Поворот <output id="rotationValue">${Math.round(o.rotation || 0)}°</output><input name="rotation" type="range" min="-180" max="180" step=".1" value="${o.rotation || 0}"></label><label>Непрозрачность <output id="opacityValue">${Math.round(o.opacity * 100)}%</output><input name="opacity" type="range" min="0" max="100" value="${o.opacity * 100}"></label>${["Слева", "Сверху", "Справа", "Снизу"].map((n, i) => `<label>Обрезать ${n.toLowerCase()} <output id="cropValue${i}">${Math.round((o.crop?.[i] || 0) * 100)}%</output><input name="crop${i}" type="range" min="0" max="45" value="${(o.crop?.[i] || 0) * 100}"></label>`).join("")}</div><label class="check-label"><input name="visible" type="checkbox" ${o.visible ? "checked" : ""}> Показывать на сайте</label></form><div class="form-actions"><button id="saveOverlay" class="primary">Сохранить размещение</button>${o.id ? '<button id="deleteOverlay" class="text-button">Переместить в архив</button>' : ""}</div>`;
  planSession = planControls({
    map, draft: overlayDraft, preview: previewOverlay, getLayer: () => overlayPreview,
    mark: value => { dirty = value; }, stopTool, imageDownloadUrl
  });
  $("replaceOverlayImage").onclick = () => openImageReplacement(overlayDraft);
  $("closeInspector").onclick = closeInspector;
  $("overlayForm").oninput = () => {
    const f = new FormData($("overlayForm"));
    overlayDraft.name = f.get("name");
    overlayDraft.rotation = Number(f.get("rotation"));
    overlayDraft.opacity = Number(f.get("opacity")) / 100;
    overlayDraft.crop = [0, 1, 2, 3].map(
      (i) => Number(f.get("crop" + i)) / 100,
    );
    overlayDraft.visible = f.has("visible");
    dirty = true;
    $("rotationValue").textContent = overlayDraft.rotation + "°";
    $("opacityValue").textContent =
      Math.round(overlayDraft.opacity * 100) + "%";
    overlayDraft.crop.forEach(
      (v, i) => ($("cropValue" + i).textContent = Math.round(v * 100) + "%"),
    );
    previewOverlay();
  };
  $("overlayForm").onsubmit = (e) => {
    e.preventDefault();
    $("saveOverlay").click();
  };
  $("moveOverlay").onclick = () => startTool("overlay");
  function scale(f) {
    planSession.remember();
    const b = overlayDraft.bounds,
      a = Kartograf.project(...b[0]),
      c = Kartograf.project(...b[1]),
      cx = (a.x + c.x) / 2,
      cy = (a.y + c.y) / 2;
    overlayDraft.bounds = [
      [
        ...Object.values(
          Kartograf.unproject(cx + (a.x - cx) * f, cy + (a.y - cy) * f),
        ),
      ],
      [
        ...Object.values(
          Kartograf.unproject(cx + (c.x - cx) * f, cy + (c.y - cy) * f),
        ),
      ],
    ];
    dirty = true;
    previewOverlay();
  }
  $("overlaySmaller").onclick = () => scale(1 / 1.1);
  $("overlayLarger").onclick = () => scale(1.1);
  $("saveOverlay").onclick = action(async () => {
    if (!overlayDraft.name.trim()) throw new Error("Укажите название плана.");
    await api("/overlays" + (o.id ? "/" + o.id : ""), {
      method: o.id ? "PATCH" : "POST",
      body: JSON.stringify(overlayDraft),
    });
    dirty = false;
    closeInspector();
    await refresh();
    $("planFilter").value = $("planSearch").value = "";
    setView("layers");
    toast("Размещение плана сохранено.");
  });
  if ($("deleteOverlay"))
    $("deleteOverlay").onclick = action(async () => {
      if (
        !(await confirmAction(
          "Переместить план в архив?",
          "Сохранённое размещение можно восстановить из архива. Несохранённые правки будут потеряны.",
          "В архив",
        ))
      )
        return;
      await api("/overlays/" + o.id, { method: "DELETE" });
      dirty = false;
      closeInspector();
      await refresh();
      setView("layers");
    });
  requestAnimationFrame(() => {
    if (!overlayDraft) return;
    map.invalidateSize();
    map.fitBounds(o.bounds, { padding: [60, 60], maxZoom: 17, animate: false });
    previewOverlay();
  });
}
function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " Б";
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + " КБ";
  return bytes >= 1024 ** 3
    ? (bytes / 1024 ** 3).toFixed(2) + " ГБ"
    : (bytes / 1024 ** 2).toFixed(1) + " МБ";
}
function basename(name) {
  return name.split(/[\\/]/).pop();
}
function renderFileQueue() {
  $("fileSelection").hidden = !files.length && !ignoredFiles.length;
  const bytes = files.reduce((n, f) => n + f.size, 0),
    pending = files.filter((f) => f.file && !f.id);
  $("fileSelection").innerHTML =
    `<div class="file-queue-heading"><strong>${files.length} файлов · ${formatBytes(bytes)}</strong><span>${files.filter((f) => f.id).length} на сервере · ${pending.length} ожидают загрузки</span></div><p class="small-text muted">Добавьте планы или контуры. Для импорта одной таблицы нажмите «Собрать карту».</p><div class="file-queue"><table><thead><tr><th>Файл</th><th>Назначение</th><th>Размер</th><th>Состояние</th><th></th></tr></thead><tbody>${files.map((f) => `<tr><td title="${esc(f.name)}">${esc(basename(f.name))}</td><td>${esc(fileKind(f.name)?.label || "Файл")}</td><td>${formatBytes(f.size)}</td><td>${esc(f.error || f.status || (f.id ? "Загружен" : "Ожидает"))}</td><td><button data-remove-file="${f.clientId || f.id}" class="text-button" ${uploading ? "disabled" : ""} aria-label="Убрать ${esc(basename(f.name))}">×</button></td></tr>`).join("")}</tbody></table></div>${ignoredFiles.length ? `<details class="ignored-files"><summary>Не используются: ${ignoredFiles.length}</summary>${ignoredFiles.map((f) => `<p><strong>${esc(basename(f.name))}</strong> — ${esc(f.reason)}</p>`).join("")}</details>` : ""}`;
  $("uploadFilesButton").disabled = uploading || !pending.length;
  $("analyzeButton").disabled = uploading || !files.length;
}
function selectFiles(input, bundle = false) {
  const incoming = Array.from(input).filter(file => fileKind(file.name));
  if (!bundle && !files.length && incoming.length === 1 && /\.xlsx?$/i.test(incoming[0].name)) {
    openWorkbook(incoming[0]);
    return;
  }
  for (const file of input) {
    const name = file.webkitRelativePath || file.name;
    if (!fileKind(name)) {
      if (!ignoredFiles.some((f) => f.name === name))
        ignoredFiles.push({ name, reason: ignoredReason(name) });
      continue;
    }
    if (
      files.some(
        (f) =>
          basename(f.name).toLowerCase() === basename(name).toLowerCase() &&
          f.size === file.size,
      )
    )
      continue;
    files.push({ clientId: crypto.randomUUID(), name, size: file.size, file });
  }
  renderFileQueue();
  if (!uploading && files.some(f => fileKind(f.name)?.kind === "table") &&
      files.some(f => fileKind(f.name)?.kind !== "table")) {
    analyze().catch(error => toast(error.message, true));
  }
}
async function ensureBatch() {
  if (batchId) return;
  const b = await api("/batches", {
    method: "POST",
    body: JSON.stringify({ settlementName: $("importSettlement").value }),
  });
  batchId = b.id;
  localStorage.setItem("gis-import-batch", batchId);
}
async function uploadPending() {
  uploading = true;
  renderFileQueue();
  try {
    await ensureBatch();
    const pending = files.filter((f) => f.file && !f.id);
    for (const item of pending) {
      item.error = null;
      item.status = "Загружается…";
      renderFileQueue();
      $("processingText").textContent = "Загружаем " + basename(item.name);
      try {
        const result = await api("/batches/" + batchId + "/files", {
          method: "POST",
          raw: true,
          body: item.file,
          headers: { "X-File-Name": encodeURIComponent(item.name) },
        });
        const localPending = files.filter((f) => f !== item && f.file && !f.id);
        files = [...result.files, ...localPending];
        ignoredFiles = [
          ...ignoredFiles,
          ...(result.ignored || []).filter(
            (f) => !ignoredFiles.some((x) => x.name === f.name),
          ),
        ];
      } catch (e) {
        item.status = null;
        item.error = e.message;
        throw e;
      }
    }
  } finally {
    uploading = false;
    renderFileQueue();
  }
}
async function resumeImport() {
  const saved =
    localStorage.getItem("gis-import-batch") ||
    (await api("/batches").catch(() => []))[0]?.id;
  if (!saved) return;
  try {
    const b = await api("/batches/" + saved);
    if (b.status === "applied") {
      localStorage.removeItem("gis-import-batch");
      return;
    }
    batchId = b.id;
    files = b.files;
    ignoredFiles = b.ignored || [];
    $("importSettlement").value = b.settlementName || "";
    renderFileQueue();
    setView("import");
    if (b.status === "ready") showReview(b.result);
    else if (b.status === "analyzing" && data.importProcessor !== "browser") {
      stage("processing");
      pollBatch();
    } else if (b.status === "analyzing") stage("upload");
  } catch {
    localStorage.removeItem("gis-import-batch");
  }
}
async function entryFiles(entry) {
  if (entry.isFile)
    return [
      await new Promise((resolve, reject) => entry.file(resolve, reject)),
    ];
  if (entry.isDirectory) {
    const reader = entry.createReader();
    let all = [],
      part;
    do {
      part = await new Promise((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      all.push(...part);
    } while (part.length);
    const result = [];
    for (const e of all) result.push(...(await entryFiles(e)));
    return result;
  }
  return [];
}
function stage(name) {
  for (const s of ["upload", "processing", "review"])
    $(s + "Stage").hidden = s !== name;
  $("step1").classList.toggle("current", name === "upload");
  $("step2").classList.toggle(
    "current",
    name === "review" || name === "processing",
  );
  $("step3").classList.toggle("current", false);
}
function analyzeInBrowser({ batch, analysisToken }) {
  return new Promise((resolve) => {
    const worker = new Worker("/admin/import-worker.js?v=excel-7");
    worker.onmessage = ({ data }) => {
      if (data.progress) {
        $("processingText").textContent = data.progress;
        return;
      }
      worker.terminate();
      resolve(data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      resolve({ error: event.message || "Не удалось запустить обработку файлов в браузере." });
    };
    worker.postMessage({ batch, analysisToken, csrf });
  });
}

async function analyze() {
  stage("processing");
  $("uploadProgress").removeAttribute("value");
  try {
    await uploadPending();
    const started = await api("/batches/" + batchId + "/analyze", {
      method: "POST",
      body: JSON.stringify({ settlementName: $("importSettlement").value }),
    });
    if (started.analysisToken) {
      const analysis = await analyzeInBrowser(started);
      await api("/batches/" + started.batch.id + "/analysis", {
        method: "POST",
        body: JSON.stringify({ analysisToken: started.analysisToken, ...analysis }),
      });
    }
    pollBatch();
  } catch (e) {
    stage("upload");
    throw e;
  }
}
async function pollBatch() {
  try {
    const b = await api("/batches/" + batchId);
    $("processingText").textContent = b.progress || "Проверяем данные…";
    if (b.status === "error") throw new Error(b.error);
    if (b.status === "ready") {
      showReview(b.result);
      return;
    }
    if (b.status === "uploading") {
      files = b.files;
      renderFileQueue();
      stage("upload");
      toast(
        "Проверка была прервана. Файлы сохранены — нажмите «Собрать карту» ещё раз.",
        true,
      );
      return;
    }
    pollTimer = setTimeout(pollBatch, 900);
  } catch (e) {
    stage("upload");
    if (batchId)
      await api("/batches/" + batchId + "/reopen", { method: "POST" }).catch(
        () => {},
      );
    toast(e.message, true);
  }
}
function showReview(r) {
  stage("review");
  reviewResult = r;
  planSelection = new Set(
    r.selectedPlanIds ||
      r.overlays.filter((o) => o.included !== false).map((o) => o.sourceFileId),
  );
  renderReviewPlanList();
  $("reviewTitle").textContent =
    r.settlements.map((s) => s.name).join(", ") +
    " · " +
    r.summary.records +
    " усадьбы";
  $("joinDescription").textContent = r.plots.length
    ? r.joinDescription : "В загруженных файлах нет новых контуров.";
  $("reviewSummary").innerHTML = [
    ["Записей в таблице", r.summary.records],
    ["Контуров в наборе", r.summary.plots],
    ["Исторических планов", r.summary.overlays],
    ["Планов выбрано", planSelection.size],
  ]
    .map(
      ([k, v]) =>
        `<div class="summary-row"><span>${k}</span><strong${k === "Планов выбрано" ? ' id="selectedPlanCount"' : k === "Исторических планов" ? ' id="foundPlanCount"' : ""}>${v}</strong></div>`,
    )
    .join("");
  $("reviewWarnings").innerHTML = r.warnings.length
    ? r.warnings
        .map(
          (w) =>
            `<button class="warning-item ${w.severity === "info" ? "info" : ""}" data-warning="${esc(w.recordNum || "")}">${esc(w.message)}</button>`,
        )
        .join("")
    : '<p class="muted small-text">Всё сошлось. Все усадьбы нашли своё место.</p>';
  $("reviewChanges").hidden = data.importProcessor !== "browser";
  $("reviewConflictOptions").hidden = !r.conflicts?.length;
  $("overwriteEdits").checked = false;
  $("reviewChangesSearch").value = "";
  $("applyButton").disabled = false;
  if (!$("reviewChanges").hidden) loadReviewChanges();
  if (!reviewMap) {
    reviewMap = createMap("reviewMap");
    reviewFeatures = new Kartograf.FeatureLayer();
    reviewMap.addLayer(reviewFeatures);
    reviewFeatures.on("click", (e) =>
      toast(
        "Усадьба " +
          e.feature.data.num +
          " · " +
          [e.feature.data.surname, e.feature.data.name]
            .filter(Boolean)
            .join(" "),
      ),
    );
  }
  renderReviewPlanMap();
  const list = r.plots.map((p, i) => {
    const rec = r.records.find(
      (x) => x.settlementId + ":" + x.num === p.recordKey,
    );
    return feature({ ...rec, id: i }, p.geometry);
  });
  reviewFeatures.setFeatures(list);
  requestAnimationFrame(() => {
    reviewMap.invalidateSize();
    const b = reviewFeatures.getBounds();
    if (b.isValid())
      reviewMap.fitBounds(b, {
        padding: [35, 35],
        maxZoom: 16,
        animate: false,
      });
  });
  $("reviewWarnings").onclick = (e) => {
    const button = e.target.closest("[data-warning]");
    if (!button) return;
    const p = r.plots.find((p) => p.legacyKey === button.dataset.warning);
    if (p)
      reviewMap.fitBounds(bounds(p.geometry), {
        padding: [60, 60],
        maxZoom: 18,
      });
    else
      toast(
        "У усадьбы " +
          button.dataset.warning +
        " нет нового контура в загруженных файлах.",
      );
  };
}
async function loadReviewChanges() {
  const request = ++reviewChangesRequest;
  const id = batchId;
  $("applyButton").disabled = true;
  $("reviewChangesSummary").textContent = "Сравниваем с рабочей базой…";
  $("reviewChangesList").hidden = true;
  $("reviewChangesSearch").hidden = $("retryReviewChanges").hidden = true;
  try {
    const { counts, records } = await api(`/batches/${id}/changes?overwrite=${Number($("overwriteEdits").checked)}`);
    if (request !== reviewChangesRequest || id !== batchId) return;
    const format = new Intl.NumberFormat("ru");
    $("reviewChangesSummary").textContent = [
      `Добавится: ${format.format(counts.created)}`,
      `Обновится: ${format.format(counts.updated)}`,
      `Без изменений: ${format.format(counts.unchanged)}`,
      ...(counts.kept ? [`С ручными правками: ${format.format(counts.kept)}`] : []),
    ].join(" · ");
    reviewGrid ??= createEstatePreview($("reviewChangesList"));
    await reviewGrid.styled;
    if (request !== reviewChangesRequest || id !== batchId) return;
    reviewGrid.setRecords(records, reviewResult.settlements);
    $("reviewChangesList").hidden = false;
    renderReviewChanges();
    $("reviewChangesSearch").hidden = !records.length;
    $("applyButton").disabled = false;
  } catch (error) {
    if (request !== reviewChangesRequest || id !== batchId) return;
    $("reviewChangesSummary").textContent = error.message || "Не удалось загрузить стили таблицы. Обновите страницу.";
    $("retryReviewChanges").hidden = false;
  }
}
function renderReviewChanges() {
  reviewGrid?.render($("reviewChangesSearch").value);
}
$("reviewChangesSearch").oninput = renderReviewChanges;
$("overwriteEdits").onchange = loadReviewChanges;
$("retryReviewChanges").onclick = loadReviewChanges;

function renderReviewPlanList() {
  if (!reviewResult) return;
  if ($("selectedPlanCount"))
    $("selectedPlanCount").textContent = planSelection.size;
  if ($("foundPlanCount"))
    $("foundPlanCount").textContent = reviewResult.overlays.length;
  $("reviewPlanList").innerHTML = reviewResult.overlays.length
    ? reviewResult.overlays
        .map(
          (o) =>
            `<article class="review-plan-card"><label><input type="checkbox" data-review-plan="${o.sourceFileId}" ${planSelection.has(o.sourceFileId) ? "checked" : ""}>Добавить в набор</label><button class="review-plan-image" data-preview-plan="${o.sourceFileId}" aria-label="Посмотреть ${esc(o.name)} на карте"><img src="${esc(planImageUrl(o.fileUrl))}" alt="${esc(o.name)}" loading="lazy"></button><strong>${esc(o.name)}</strong><small>${o.georeferenced ? "Есть геопривязка · без обрезки" : "Размещение вручную · без обрезки"}</small><div><button class="text-button" data-preview-plan="${o.sourceFileId}">Посмотреть на карте</button><button class="text-button" data-replace-plan="${o.sourceFileId}">Заменить изображение</button><a class="text-button" href="${esc(imageDownloadUrl(o))}" download>Скачать PNG</a><button class="text-button danger-text" data-delete-plan="${o.sourceFileId}" aria-label="Удалить план ${esc(o.name)}">Удалить</button></div></article>`,
        )
        .join("")
    : '<p class="muted">В наборе нет изображений планов. Их можно добавить позже.</p>';
  $("deleteUnselectedPlans").disabled = !reviewResult.overlays.some(
    (o) => !planSelection.has(o.sourceFileId),
  );
}
function renderReviewPlanMap(isolatedId = null) {
  if (!reviewMap || !reviewResult) return;
  reviewPlans.forEach((l) => reviewMap.removeLayer(l));
  const selected = reviewResult.overlays.filter((o) =>
    isolatedId
      ? o.sourceFileId === isolatedId
      : planSelection.has(o.sourceFileId),
  );
  reviewPlans = selected.map(
    (o) =>
      new Kartograf.ImageOverlay(planImageUrl(o.fileUrl), o.bounds, {
        opacity: isolatedId ? 0.8 : 0.5,
        rotation: o.rotation,
        crop: o.crop,
        zIndex: 100,
      }),
  );
  reviewPlans.forEach((l) => reviewMap.addLayer(l));
  if (isolatedId) {
    const plan = selected[0];
    if (plan) {
      reviewMap.fitBounds(plan.bounds, {
        padding: [30, 30],
        maxZoom: 17,
        animate: false,
      });
      $("reviewPlanNote").textContent =
        `Открыт план «${plan.name}». ${plan.placementNote || "Географическое положение прочитано из файла. Изображение показано целиком."}`;
      $("reviewPlanNote").hidden = false;
    }
  } else {
    $("reviewPlanNote").hidden = true;
    const b = reviewFeatures.getBounds();
    if (b.isValid())
      reviewMap.fitBounds(b, {
        padding: [35, 35],
        maxZoom: 16,
        animate: false,
      });
  }
}
async function deleteReviewPlans(ids) {
  let response;
  for (const id of ids)
    response = await api("/batches/" + batchId + "/plans/" + id, {
      method: "DELETE",
    });
  if (response) {
    reviewResult = response.result;
    files = response.files;
    for (const id of ids) planSelection.delete(id);
    renderReviewPlanList();
    renderReviewPlanMap();
    toast(`Удалено планов: ${ids.length}. Исходники на компьютере сохранены.`);
  }
}
$("reviewPlanList").onchange = async (event) => {
  const checkbox = event.target.closest("[data-review-plan]");
  if (!checkbox) return;
  if (checkbox.checked) planSelection.add(checkbox.dataset.reviewPlan);
  else planSelection.delete(checkbox.dataset.reviewPlan);
  renderReviewPlanList();
  renderReviewPlanMap();
  try {
    await api("/batches/" + batchId + "/selection", {
      method: "PATCH",
      body: JSON.stringify({ planIds: [...planSelection] }),
      keepalive: true,
    });
  } catch (error) {
    toast("Не удалось сохранить выбор планов: " + error.message, true);
  }
};
$("reviewPlanList").onclick = action(async (event) => {
  const replace = event.target.closest("[data-replace-plan]");
  if (replace) {
    openImageReplacement(
      reviewResult.overlays.find(
        (o) => o.sourceFileId === replace.dataset.replacePlan,
      ),
      true,
    );
    return;
  }
  const preview = event.target.closest("[data-preview-plan]");
  if (preview) {
    renderReviewPlanMap(preview.dataset.previewPlan);
    $("reviewMap").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const remove = event.target.closest("[data-delete-plan]");
  if (remove) await deleteReviewPlans([remove.dataset.deletePlan]);
});
$("showAllReviewPlans").onclick = () => renderReviewPlanMap();
$("deleteUnselectedPlans").onclick = action(async () => {
  const ids = reviewResult.overlays
    .filter((o) => !planSelection.has(o.sourceFileId))
    .map((o) => o.sourceFileId);
  if (
    ids.length &&
    (await confirmAction(
      "Удалить невыбранные планы?",
      `Будет удалено ${ids.length} загруженных изображений. Исходная папка на компьютере останется без изменений.`,
      "Удалить из набора",
    ))
  )
    await deleteReviewPlans(ids);
});
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ key: $("key").value }),
    });
    $("key").value = "";
    await boot();
  } catch (error) {
    $("loginError").textContent =
      error.message === "INVALID_KEY"
        ? "Неверный ключ доступа."
        : error.message;
  }
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-view]");
  if (b) setView(b.dataset.view);
});
$("recordList").onclick = (e) => {
  const b = e.target.closest("[data-record]");
  if (b) openRecord(Number(b.dataset.record));
};
let searchDelay;
$("search").oninput = () => { clearTimeout(searchDelay); searchDelay = setTimeout(renderRecords, 130); };
$("settlement").onchange = () => {
  renderRecords();
  fit();
};
$("issuesFilter").onclick = $("showIssues").onclick = () => {
  issuesOnly = !issuesOnly;
  setView("map");
  renderRecords();
};
$("fitMap").onclick = fit;
$("togglePlans").onclick = () => {
  plansOn = !plansOn;
  renderPlans();
  renderHistoricalFeatures();
};
$("newRecord").onclick = () => {
  if (!data.settlements.length) {
    toast("Сначала загрузите набор с поселением.", true);
    setView("import");
    return;
  }
  openRecord(null);
};
$("chooseFolder").onclick = (e) => {
  e.stopPropagation();
  $("folderInput").click();
};
$("chooseFiles").onclick = (e) => {
  e.stopPropagation();
  $("filesInput").click();
};
$("dropZone").onclick = (e) => {
  if (!e.target.closest("button")) $("folderInput").click();
};
$("dropZone").onkeydown = (e) => {
  if (e.key === "Enter" && e.target === $("dropZone")) $("folderInput").click();
};
$("folderInput").onchange = (e) => { selectFiles(e.target.files); e.target.value = ""; };
$("filesInput").onchange = (e) => { selectFiles(e.target.files); e.target.value = ""; };
$("dropZone").ondragover = (e) => {
  e.preventDefault();
  $("dropZone").classList.add("dragover");
};
$("dropZone").ondragleave = () => $("dropZone").classList.remove("dragover");
$("dropZone").ondrop = action(async (e) => {
  e.preventDefault();
  $("dropZone").classList.remove("dragover");
  const entries = [...e.dataTransfer.items]
    .map((x) => x.webkitGetAsEntry?.())
    .filter(Boolean);
  if (entries.length) {
    const selected = [];
    for (const entry of entries) selected.push(...(await entryFiles(entry)));
    selectFiles(selected);
  } else selectFiles(e.dataTransfer.files);
});
$("analyzeButton").onclick = action(analyze);
$("uploadFilesButton").onclick = action(async () => {
  await uploadPending();
  toast("Файлы загружены. Можно добавить ещё или собрать карту.");
});
$("fileSelection").onclick = action(async (event) => {
  const button = event.target.closest("[data-remove-file]");
  if (!button || uploading) return;
  const item = files.find(
    (f) => (f.clientId || f.id) === button.dataset.removeFile,
  );
  if (!item) return;
  if (item.id)
    await api("/batches/" + batchId + "/files/" + item.id, {
      method: "DELETE",
    });
  files = files.filter((f) => f !== item);
  renderFileQueue();
});
$("restartImport").onclick = action(async () => {
  clearTimeout(pollTimer);
  if (batchId) await api("/batches/" + batchId + "/reopen", { method: "POST" });
  stage("upload");
  renderFileQueue();
});
$("applyButton").onclick = action(async () => {
  const result = await api("/batches/" + batchId + "/apply", {
    method: "POST",
    body: JSON.stringify({
      mode: "merge",
      overwrite: $("overwriteEdits").checked,
      planIds: [...planSelection],
    }),
  });
  await refresh({ fitMap: true });
  if (result.created || result.updated) reviewData();
  else setView("map");
  stage("upload");
  files = [];
  ignoredFiles = [];
  batchId = null;
  localStorage.removeItem("gis-import-batch");
  renderFileQueue();
  $("fileSelection").hidden = true;
  $("analyzeButton").disabled = true;
  toast(
    `Добавлено: ${result.created}. Обновлено: ${result.updated}. Ручных правок сохранено: ${result.kept}.`,
  );
});
$("planSearch").oninput = $("planFilter").onchange = renderLayers;
$("layerGrid").onclick = action(async (e) => {
  const remove = e.target.closest("[data-archive-plan]");
  if (remove) {
    const plan = data.overlays.find(o=>o.id===Number(remove.dataset.archivePlan));
    if (await confirmAction("Убрать план в архив?", plan.name + ". Его можно вернуть из раздела «Архив».", "В архив")) {
      await api("/overlays/"+plan.id,{method:"DELETE"});
      await refresh();
      toast("План в архиве.");
    }
    return;
  }
  const b = e.target.closest("[data-layer]");
  if (b)
    openOverlay(data.overlays.find((o) => o.id === Number(b.dataset.layer)));
});
$("layerGrid").onchange = action(async (e) => {
  const b = e.target.closest("[data-layer-toggle]");
  if (!b) return;
  await api("/overlays/" + b.dataset.layerToggle, {
    method: "PATCH",
    body: JSON.stringify({ visible: b.checked }),
  });
  await refresh();
});
$("addImage").onclick = () => $("imageInput").click();
$("imageInput").onchange = action(async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  toast("Готовим изображение…");
  const image = await api("/image", { method: "POST", raw: true, body: file });
  const c = map.getCenter(),
    center = Kartograf.project(c.lat, c.lng);
  const halfWidth = (Math.max(400, map.W) * 0.3) / map.worldSize,
    halfHeight = (halfWidth * image.height) / image.width;
  const sw = Kartograf.unproject(center.x - halfWidth, center.y + halfHeight),
    ne = Kartograf.unproject(center.x + halfWidth, center.y - halfHeight);
  const b = [
    [sw.lat, sw.lng],
    [ne.lat, ne.lng],
  ];
  openOverlay({
    name: file.name.replace(/\.[^.]+$/, ""),
    fileUrl: image.fileUrl,
    bounds: b,
    opacity: 0.6,
    rotation: 0,
    crop: [0, 0, 0, 0],
    visible: true,
  });
  e.target.value = "";
});
const siteEditor = createSiteEditor($("editorView"), {
  api, toast, confirmDiscard,
  async refresh() {
    await refresh({ refreshEditor: false });
    return getEditorSnapshot();
  },
  async openRecord(id) {
    if (await setView("map")) openRecord(id);
  },
});

$("publishButton").onclick = action(() => studio.compare());
async function publishReviewed(revision) {
  if (dirty || (view === "editor" && siteEditor.hasChanges()))
    throw new Error("Сначала сохраните открытые правки.");
  if (
    !(await confirmAction(
      "Опубликовать карту?",
      "Посетители увидят текущие данные, глоссарий, фильтры, тексты и исторические планы. Предыдущая версия останется в истории.",
      "Опубликовать",
      true,
    ))
  )
    return;
  const r = await api("/publish", {
    method: "POST",
    body: JSON.stringify({ note: $("releaseNote").value, revision }),
  });
  await refresh();
  toast("На сайте опубликована версия №" + r.id);
  return true;
}
$("releaseList").onclick = action(async (e) => {
  const compare = e.target.closest("[data-compare]");
  if (compare) return studio.compare(Number(compare.dataset.compare));
  const b = e.target.closest("[data-restore]");
  if (!b) return;
  if (dirty && !await canLeave()) return;
  if (
    !(await confirmAction(
      "Вернуть версию №" + b.dataset.restore + "?",
      "Черновик целиком заменится этой версией. Текущие данные попадут в резервную копию. Сайт останется без изменений до публикации.",
      "Восстановить",
    ))
  )
    return;
  await api("/restore/" + b.dataset.restore, { method: "POST", body: JSON.stringify({draftOnly:true}) });
  await refresh({ fitMap: true });
  toast("Версия восстановлена в черновике. Проверьте её перед публикацией.");
});
$("logout").onclick = action(async () => {
  if (view === "editor" && !await siteEditor.canLeave()) return;
  if (dirty && !await canLeave()) return;
  await api("/api/admin/logout", { method: "POST" });
  window.removeEventListener("beforeunload", warnUnload);
  location.reload();
});
window.addEventListener("beforeunload", warnUnload);
function warnUnload(e) {
  if (dirty || (view === "editor" && siteEditor.hasChanges())) {
    e.preventDefault();
    e.returnValue = "";
  }
}
document.addEventListener("keydown", (e) => {
  if ($("app").hidden || document.querySelector("dialog[open]") || $("editorView").shadowRoot?.querySelector("dialog[open]")) return;
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyS") {
    if (view === "editor") {
      e.preventDefault();
      siteEditor.save();
    } else if (view === "map" && (editing || overlayDraft)) {
      e.preventDefault();
      $(editing ? "saveRecord" : "saveOverlay").click();
    }
    return;
  }
  if (e.key !== "Escape") return;
  const menu = $("mobileMenu");
  if (menu.getAttribute("aria-expanded") === "true" && menu.offsetWidth) {
    menu.click();
    menu.focus();
  } else if (tool) {
    $("cancelTool")?.click();
  }
});
const studio = createTools({api,esc,action,confirmAction,toast,refresh,reviewData,
  createImportTable, createMap, feature, planImageUrl, adminTheme, publishReviewed,
  canNavigate: () => !dirty && !(view === "editor" && siteEditor.hasChanges())
});
boot().catch((e) => {
  $("loginError").textContent = e.message;
  toast(e.message, true);
});

$("mobileMenu").onclick = () => {
  const sidebar = $("workspaceNav");
  const expanded = sidebar.classList.toggle("expanded");
  $("mobileMenu").setAttribute("aria-expanded", String(expanded));
  if (expanded) sidebar.querySelector("nav button.active")?.focus();
};

import { initExcelReview } from "./editor-excel.js?v=studio-6";
const openWorkbook = initExcelReview({api, latestRelease: () => data.releases[0]?.id, refresh, confirmAction, toast, createImportTable, prepareBundle: file => selectFiles([file], true)});
