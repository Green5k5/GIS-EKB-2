// Навигация между страницами
function initNavigation() {
  document.querySelectorAll(".nav-item").forEach(el => {
    el.addEventListener("click", function (e) {
      e.preventDefault();
      const pg = this.dataset.page;
      document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
      document.querySelectorAll(`.nav-item[data-page="${pg}"]`).forEach(n => n.classList.add("active"));
      document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
      document.getElementById("page-" + pg).classList.add("active");
      if (pg === "info") renderInfographics();
      closeMobile();
      if (pg !== "map" && typeof setMobileSidebar === "function") setMobileSidebar(false);

      const navCounter = document.getElementById("navCounter");
      if (navCounter) navCounter.style.display = pg === "map" ? "block" : "none";

      const mapEl = document.getElementById("map");
      const sidebar = document.querySelector(".sidebar");
      if (pg === "map") {
        if (mapEl) mapEl.style.visibility = "visible";
        if (sidebar) sidebar.style.visibility = "visible";
        setTimeout(() => {
          if (window.map) window.map.invalidateSize();
        }, 100);
      } else {
        if (mapEl) mapEl.style.visibility = "hidden";
        if (sidebar) sidebar.style.visibility = "hidden";
      }
    });
  });
}

// Бургер-меню
function initBurger() {
  const burgerBtn = document.getElementById("burgerBtn");
  if (burgerBtn) {
    burgerBtn.addEventListener("click", () => {
      const mobileMenu = document.getElementById("mobileMenu");
      if (!mobileMenu) return;
      const isOpen = mobileMenu.classList.toggle("show");
      mobileMenu.setAttribute("aria-hidden", String(!isOpen));
      burgerBtn.setAttribute("aria-expanded", String(isOpen));
      burgerBtn.setAttribute("aria-label", isOpen ? "Закрыть меню" : "Открыть меню");
      document.body.classList.toggle("mobile-menu-open", isOpen);
      document.querySelectorAll(".page").forEach(page => page.toggleAttribute("inert", isOpen));
    });
  }
}

// Источники карт: открытие кнопкой и закрытие вне панели на любом устройстве.
function initSourcesPanel() {
  const panel = document.getElementById("sourcesPanel");
  const trigger = document.getElementById("sourcesPanelTrigger");
  if (!panel || !trigger) return;

  const setOpen = open => {
    panel.classList.toggle("open", open);
    trigger.setAttribute("aria-expanded", String(open));
  };
  trigger.addEventListener("click", e => {
    e.stopPropagation();
    setOpen(!panel.classList.contains("open"));
  });
  document.addEventListener("click", e => {
    if (!panel.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") setOpen(false);
  });
}

// Поиск с выпадающим списком
function initSearch() {
  const inp = document.getElementById("searchInput");
  const clr = document.getElementById("searchClear");
  if (!inp) return;

  inp.addEventListener("input", function () {
    if (clr) clr.className = "search-clear" + (this.value ? " show" : "");
    searchQuery = this.value.trim();
    if (typeof update === 'function') update();
    setMapTable(true);
    zoomToSelection();
  });
}

function showSearchResults(q, filtered) {
  const res = document.getElementById("searchResults");
  if (!res) return;
  if (!q || q.length < 2) {
    res.className = "search-results";
    res.innerHTML = "";
    return;
  }
  const matches = (filtered ?? getFiltered()).slice(0, 15);
  if (!matches.length) {
    res.className = "search-results";
    res.innerHTML = "";
    return;
  }
  let html = "";
  matches.forEach(d => {
    const fn = [d.surname, d.name, d.patronymic].filter(Boolean).join(" ");
    html += `<div class="search-result" onclick="focusOnItem(${d.id})">
              <b>${esc(fn)}</b> <span style="color:var(--muted);font-size:10px">${esc(d.settlement)}, №${esc(formatNum(d.num))}</span>
            </div>`;
  });
  res.innerHTML = html;
  res.className = "search-results show";
}

/* =====================================================================
   Превью скана для фона плашки.
   Через fetch берём только ссылку (cloud-api.yandex.net отдаёт CORS),
   а саму картинку кладём в CSS через background-image — тогда CORS
   не нужен, и картинка работает и в Chrome, и в Safari, и на телефоне.
   ===================================================================== */
const scanPreviewUrlCache = new Map();   // scanUrl -> Promise<string|null>
const scanPreviewById = new Map();       // id -> url (уже полученный)

function fetchScanPreviewUrl(scanUrl) {
  if (!scanUrl) return Promise.resolve(null);
  if (scanPreviewUrlCache.has(scanUrl)) return scanPreviewUrlCache.get(scanUrl);
  // Скан лежит на сайте или по прямой ссылке - превью и есть сама картинка
  if (!isYandexDiskUrl(scanUrl)) return Promise.resolve(scanUrl);

  const promise = (async () => {
    try {
      const api = "https://cloud-api.yandex.net/v1/disk/public/resources"
        + "?fields=preview&preview_size=L&public_key=" + encodeURIComponent(scanUrl);
      const r = await fetch(api);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const data = await r.json();
      return data.preview || null;
    } catch (err) {
      console.warn("Не удалось получить ссылку на превью скана", scanUrl, err);
      return null;
    }
  })();

  scanPreviewUrlCache.set(scanUrl, promise);
  return promise;
}

// Проверяем, что картинка реально отдаётся браузером (без CORS-обёртки).
// Возвращает промис с url, если загрузка удалась, иначе null.
function probeImage(url) {
  if (!url) return Promise.resolve(null);
  return new Promise(resolve => {
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.onload = () => resolve(url);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Кладём превью на фон .scan-block в карточке усадьбы
function applyScanPreview(item, cardEl) {
  if (!item || !item.scanUrl || !cardEl) return;
  const block = cardEl.querySelector(".scan-block");
  if (!block) return;

  const apply = (url) => {
    if (!url || !block.isConnected) return;
    block.classList.add("has-preview");
    block.style.setProperty("--scan-preview-url", `url("${url}")`);
  };

  const cached = scanPreviewById.get(item.id);
  if (cached) { apply(cached); return; }

  fetchScanPreviewUrl(item.scanUrl)
    .then(url => probeImage(url))
    .then(url => {
      if (!url) return;
      scanPreviewById.set(item.id, url);
      apply(url);
    });
}

/* ===== Модалка скана ===== */
const scanView = {
  zoom: 1,
  x: 0,
  y: 0,
  pointers: new Map(),
  dragStart: null,
  pinchDistance: 0,
  pinchCenter: null,
  fitZoom: 1,
  fitted: false,
  generation: 0
};

function applyScanTransform() {
  const modal = document.getElementById("scanModal");
  const image = modal?.querySelector(".scan-modal-image");
  const zoomLabel = modal?.querySelector(".scan-zoom-label");
  if (!image) return;
  image.style.transform = `translate(-50%, -50%) translate(${scanView.x}px, ${scanView.y}px) scale(${scanView.zoom})`;
  if (zoomLabel) zoomLabel.textContent = `${Math.round(scanView.zoom * 100)}%`;
  const body = modal.querySelector('.scan-modal-body');
  body.style.backgroundPosition = `calc(50% + ${scanView.x}px) calc(50% + ${scanView.y}px)`;
}

function fitScanToView() {
  const body = document.querySelector('#scanModal .scan-modal-body');
  const image = body?.querySelector('.scan-modal-image');
  if (!image?.naturalWidth || !image.naturalHeight) return;
  scanView.fitZoom = Math.min(1, Math.max(1, body.clientWidth - 64) / image.naturalWidth, Math.max(1, body.clientHeight - 96) / image.naturalHeight);
  scanView.zoom = scanView.fitZoom;
  scanView.x = scanView.y = 0;
  scanView.fitted = true;
  applyScanTransform();
}

function zoomScanAt(nextZoom, clientX, clientY) {
  const body = document.querySelector("#scanModal .scan-modal-body");
  if (!body) return;
  nextZoom = Math.min(8, Math.max(Math.min(.05, scanView.fitZoom), nextZoom));
  const rect = body.getBoundingClientRect();
  const pointX = (clientX ?? rect.left + rect.width / 2) - (rect.left + rect.width / 2);
  const pointY = (clientY ?? rect.top + rect.height / 2) - (rect.top + rect.height / 2);
  const ratio = nextZoom / scanView.zoom;
  scanView.x = pointX + (scanView.x - pointX) * ratio;
  scanView.y = pointY + (scanView.y - pointY) * ratio;
  scanView.zoom = nextZoom;
  scanView.fitted = false;
  applyScanTransform();
}

function initScanGestures(modal) {
  const body = modal.querySelector(".scan-modal-body");

  body.addEventListener("wheel", e => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? body.clientHeight : 1;
    if (e.shiftKey || (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
      scanView.x -= (e.deltaX || e.deltaY) * unit;
      if (!e.shiftKey) scanView.y -= e.deltaY * unit;
      scanView.fitted = false;
      applyScanTransform();
    } else {
      const delta = Math.max(-300, Math.min(300, e.deltaY * unit));
      zoomScanAt(scanView.zoom * Math.exp(-delta * (e.ctrlKey ? .01 : .0025)), e.clientX, e.clientY);
    }
  }, { passive: false });

  body.addEventListener("dblclick", e => {
    if (scanView.zoom > scanView.fitZoom * 1.8) fitScanToView();
    else zoomScanAt(scanView.zoom * 2, e.clientX, e.clientY);
  });

  body.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    if (e.target.closest('.scan-modal-status')) return;
    e.preventDefault();
    body.setPointerCapture(e.pointerId);
    scanView.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    scanView.dragStart = { x: e.clientX, y: e.clientY, viewX: scanView.x, viewY: scanView.y };
    if (scanView.pointers.size === 2) {
      const points = [...scanView.pointers.values()];
      scanView.pinchDistance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      scanView.pinchCenter = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    }
    body.classList.add("is-dragging");
  });

  body.addEventListener("pointermove", e => {
    if (!scanView.pointers.has(e.pointerId)) return;
    scanView.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (scanView.pointers.size === 2) {
      const points = [...scanView.pointers.values()];
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      const centerX = (points[0].x + points[1].x) / 2;
      const centerY = (points[0].y + points[1].y) / 2;
      if (scanView.pinchDistance && scanView.pinchCenter) {
        zoomScanAt(scanView.zoom * distance / scanView.pinchDistance, scanView.pinchCenter.x, scanView.pinchCenter.y);
        scanView.x += centerX - scanView.pinchCenter.x;
        scanView.y += centerY - scanView.pinchCenter.y;
        applyScanTransform();
      }
      scanView.pinchDistance = distance;
      scanView.pinchCenter = { x: centerX, y: centerY };
    } else if (scanView.dragStart) {
      scanView.x = scanView.dragStart.viewX + e.clientX - scanView.dragStart.x;
      scanView.y = scanView.dragStart.viewY + e.clientY - scanView.dragStart.y;
      scanView.fitted = false;
      applyScanTransform();
    }
  });

  const endPointer = e => {
    scanView.pointers.delete(e.pointerId);
    scanView.pinchDistance = 0;
    scanView.pinchCenter = null;
    if (scanView.pointers.size === 1) {
      const point = [...scanView.pointers.values()][0];
      scanView.dragStart = { x: point.x, y: point.y, viewX: scanView.x, viewY: scanView.y };
    } else {
      scanView.dragStart = null;
      body.classList.remove("is-dragging");
    }
  };
  body.addEventListener("pointerup", endPointer);
  body.addEventListener("pointercancel", endPointer);
  body.addEventListener("lostpointercapture", endPointer);
  new ResizeObserver(() => {
    if (modal.classList.contains('open') && scanView.fitted) fitScanToView();
  }).observe(body);
}

function ensureScanModal() {
  let modal = document.getElementById("scanModal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "scanModal";
  modal.className = "scan-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "scanModalTitle");
  modal.innerHTML = `
    <div class="scan-modal-dialog">
      <div class="scan-modal-toolbar">
        <div class="scan-modal-title" id="scanModalTitle">Цифровой образ</div>
        <div class="scan-modal-actions">
          <button type="button" onclick="changeScanZoom(-0.25)" aria-label="Уменьшить">−</button>
          <button type="button" class="scan-zoom-label" onclick="resetScanZoom()" aria-label="Масштаб 100 процентов" title="Показать в масштабе 100%">100%</button>
          <button type="button" onclick="changeScanZoom(0.25)" aria-label="Увеличить">+</button>
          <button type="button" class="scan-fit" onclick="fitScanToView()" aria-label="Вписать в окно" title="Вписать в окно"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></svg></button>
          <button type="button" class="scan-modal-close" onclick="closeScan()" aria-label="Закрыть">×</button>
        </div>
      </div>
      <div class="scan-modal-body">
        <div class="scan-modal-status">Загрузка цифрового образа…</div>
        <img class="scan-modal-image" alt="Цифровой образ ведомости" referrerpolicy="no-referrer" />
        <div class="scan-modal-hint">Колесо или щипок — масштаб · перетаскивание — перемещение · Shift + колесо — сдвиг</div>
      </div>
    </div>`;
  modal.addEventListener("click", e => { if (e.target === modal) closeScan(); });
  document.body.appendChild(modal);
  initScanGestures(modal);
  return modal;
}

function openEstateScan(id) {
  const item = allData.find(record => Number(record.id) === Number(id));
  if (item) return openScan(item.scanUrl, item.source);
}

async function openScan(url, source = "") {
  if (!url) return;
  const modal = ensureScanModal();
  modal.querySelector(".scan-modal-title").textContent = formatArchiveSource(source) || "Цифровой образ";
  const image = modal.querySelector(".scan-modal-image");
  const status = modal.querySelector(".scan-modal-status");
  const generation = ++scanView.generation;
  image.onload = image.onerror = null;
  image.removeAttribute("src");
  image.style.display = "none";
  status.style.display = "block";
  status.textContent = "Загрузка цифрового образа…";
  modal.classList.remove("image-ready");
  modal.classList.add("open");
  document.body.classList.add("scan-modal-open");
  resetScanZoom();

  try {
    // Скан может лежать на Яндекс Диске (публичная ссылка) или прямо на сайте
    // (assets/scans/…) / по прямой ссылке на картинку.
    const imageUrl = isYandexDiskUrl(url) ? await yandexDiskImageUrl(url) : url;
    if (generation !== scanView.generation) return;
    if (!imageUrl) throw new Error("Ссылка на изображение не получена");
    image.onload = () => {
      status.style.display = "none";
      image.style.display = "block";
      modal.classList.add("image-ready");
      fitScanToView();
    };
    image.onerror = () => showScanError(status, image, url);
    image.src = imageUrl;
  } catch (error) {
    if (generation !== scanView.generation) return;
    console.error("Не удалось загрузить цифровой образ", error);
    showScanError(status, image, url);
  }
}

function isYandexDiskUrl(url) {
  return /^https?:\/\/(disk\.yandex\.[a-z]+|yadi\.sk)\//i.test(String(url));
}

async function yandexDiskImageUrl(url) {
  const api = "https://cloud-api.yandex.net/v1/disk/public/resources";
  const response = await fetch(api + "?fields=preview&preview_size=XXXL&public_key=" + encodeURIComponent(url));
  if (!response.ok) throw new Error("Yandex Disk API: " + response.status);
  const data = await response.json();
  if (data.preview) return data.preview;
  const downloadResponse = await fetch(api + "/download?public_key=" + encodeURIComponent(url));
  if (!downloadResponse.ok) throw new Error("Yandex Disk download API: " + downloadResponse.status);
  return (await downloadResponse.json()).href;
}

function showScanError(status, image, url) {
  image.style.display = "none";
  status.style.display = "block";
  const where = isYandexDiskUrl(url) ? "на Яндекс Диске" : "в отдельной вкладке";
  status.innerHTML = `Не удалось показать цифровой образ.<br><a href="${esc(url)}" target="_blank" rel="noopener">Открыть его ${where}</a>`;
}

function closeScan() {
  const modal = document.getElementById("scanModal");
  if (!modal) return;
  scanView.generation++;
  modal.classList.remove("open");
  modal.classList.remove("image-ready", "is-zoomed");
  document.body.classList.remove("scan-modal-open");
  const image = modal.querySelector(".scan-modal-image");
  if (image) { image.onload = image.onerror = null; image.removeAttribute("src"); }
  resetScanZoom();
  modal.querySelector('.scan-modal-body').classList.remove('is-dragging');
}

function changeScanZoom(delta) { zoomScanAt(scanView.zoom * (delta > 0 ? 1.25 : 1 / 1.25)); }

function resetScanZoom() {
  scanView.zoom = 1;
  scanView.x = 0;
  scanView.y = 0;
  scanView.pointers.clear();
  scanView.dragStart = null;
  scanView.pinchDistance = 0;
  scanView.pinchCenter = null;
  scanView.fitted = false;
  applyScanTransform();
}

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.getElementById("scanModal")?.classList.contains("open")) closeScan();
});

/* ===== Показ выбранного участка ===== */
function closeSelected(keepMapGroup = false) {
  selectMapTableRow(null);
  const sec = document.getElementById("selectedSection");
  const card = document.getElementById("selectedCard");
  if (sec) sec.style.display = "none";
  if (card) card.innerHTML = "";
  if (!keepMapGroup || !mapGroupSelection.size) setMapEstateSelection(null);
  if (window.map) window.map.closePopup();
}

function showSelected(item) {
  selectMapTableRow(item.id);
  const sec = document.getElementById("selectedSection");
  if (!sec) return;
  sec.style.display = "block";

  const fn = [item.surname, item.name, item.patronymic].filter(Boolean).join(" ");
  let h = `<button type="button" class="selected-card-close" onclick="closeSelected(true)" aria-label="Закрыть карточку">×</button>
           <div class="selected-title">Усадьба №${esc(formatNum(item.num))}</div>
           <div class="selected-owner">${esc(fn)}</div>`;

  [
    ["Сословно-профессиональная группа", item.soslovie],
    ["Семейное положение", item.familyStatus],
    ["Тип", item.buildingType],
    ["Чин", item.rank],
    ["Служба", item.serviceType],
    ["Место приписки", item.registrationPlace],
    ["Место службы", item.servicePlace],
    ["Улица", item.street],
    ["Площадь", item.area_sazh ? item.area_sazh + " саж." : ""],
    ["Источник", formatArchiveSource(item.source)]
  ].forEach(f => {
    if (f[1]) h += `<div class="sf"><span class="sl">${f[0]}</span><span class="sv">${esc(f[1])}</span></div>`;
  });

  if (item.scanUrl) {
    // Плашка скана. Фон-скан подставляется асинхронно после рендера карточки.
    h += `<div class="scan-block">
            <div class="scan-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M3 3C3 1.9 3.9 1 5 1H15L21 7V21C21 22.1 20.1 23 19 23H5C3.9 23 3 22.1 3 21V3Z"/>
                <path d="M15 1V5C15 6.1 15.9 7 17 7H21"/>
                <line x1="7" y1="11" x2="17" y2="11"/>
                <line x1="7" y1="15" x2="15" y2="15"/>
              </svg>
            </div>
            <div class="scan-text">
              <b>Источник</b>
              <a href="#" onclick="openEstateScan(${Number(item.id)}); return false;">Открыть цифровой образ</a>
            </div>
          </div>`;
  }

  const card = document.getElementById("selectedCard");
  if (card) card.innerHTML = h;

  // Асинхронно подгружаем превью скана и кладём на фон плашки
  if (item.scanUrl && card) {
    applyScanPreview(item, card);
  }

  if (isMobileMapLayout()) {
    if (window.map) window.map.closePopup();
    setMobileSidebar(true);
    window.setTimeout(() => {
      const content = document.getElementById("sidebarContent");
      if (content) content.scrollTo({ top: Math.max(0, sec.offsetTop - 72), behavior: "smooth" });
    }, 220);
  }
}

/* ===== Обновление статистики и бейджа ===== */
function updateStats(filtered) {
  const statShown = document.getElementById("statShown");
  const statTotal = document.getElementById("statTotal");
  if (statShown) statShown.textContent = filtered.length;
  if (statTotal) statTotal.textContent = allData.length;

  let dims = 0;
  FILTERS.forEach(f => { if (state[f.key].size) dims++; });
  if (areaRangeActive()) dims++;

  const badge = document.getElementById("crossBadge");
  if (badge) {
    badge.className = dims >= 2 ? "cross-badge show" : "cross-badge";
  }
  const crossText = document.getElementById("crossText");
  if (crossText && dims >= 2) crossText.textContent = `Перекрёстная фильтрация: ${dims} изм.`;

  const mobileStatus = document.getElementById("mobileMapStatus");
  if (mobileStatus) {
    mobileStatus.textContent = dims
      ? `${filtered.length.toLocaleString("ru-RU")} объектов · фильтров: ${dims}`
      : `${filtered.length.toLocaleString("ru-RU")} объектов на карте`;
  }
}

function initOrientationWarning() {
  const hint = document.getElementById("landscapeHint");
  if (hint) hint.remove();
}

function isMobileMapLayout() {
  return window.matchMedia("(max-width: 768px)").matches;
}

function setMobileSidebar(open) {
  const sidebar = document.querySelector(".map-page .sidebar");
  const handle = document.getElementById("sidebarHandle");
  const backdrop = document.getElementById("sidebarBackdrop");
  const content = document.getElementById("sidebarContent");
  if (!sidebar) return;

  const mobileLayout = isMobileMapLayout();
  const shouldOpen = Boolean(open && mobileLayout);
  sidebar.classList.toggle("show", shouldOpen);
  if (handle) {
    handle.setAttribute("aria-expanded", String(shouldOpen));
    handle.setAttribute("aria-label", shouldOpen ? "Свернуть фильтры" : "Открыть фильтры и поиск");
  }
  if (backdrop) {
    backdrop.classList.toggle("show", shouldOpen);
    backdrop.tabIndex = shouldOpen ? 0 : -1;
  }
  if (content) {
    content.toggleAttribute("inert", mobileLayout && !shouldOpen);
    if (mobileLayout && !shouldOpen) content.setAttribute("aria-hidden", "true");
    else content.removeAttribute("aria-hidden");
  }
  document.body.classList.toggle("mobile-sidebar-open", shouldOpen);
}

function initSidebarDrag() {
  const sidebar = document.querySelector(".sidebar");
  const handle = document.querySelector(".sidebar-handle");
  const backdrop = document.getElementById("sidebarBackdrop");
  if (!handle || !sidebar) return;

  let startY = 0, startTransform = 0, dragging = false, moved = false, suppressClick = false;

  handle.addEventListener("click", () => {
    if (suppressClick) { suppressClick = false; return; }
    setMobileSidebar(!sidebar.classList.contains("show"));
  });

  if (backdrop) backdrop.addEventListener("click", () => setMobileSidebar(false));

  handle.addEventListener("touchstart", function (e) {
    if (!window.matchMedia("(max-width: 768px) and (orientation: portrait)").matches) return;
    dragging = true;
    moved = false;
    startY = e.touches[0].clientY;
    const style = getComputedStyle(sidebar);
    const matrix = new DOMMatrix(style.transform);
    startTransform = matrix.m42;
    sidebar.style.transition = "none";
  });

  document.addEventListener("touchmove", function (e) {
    if (!dragging) return;
    const dy = e.touches[0].clientY - startY;
    moved = moved || Math.abs(dy) > 6;
    const closedY = Math.max(0, sidebar.offsetHeight - 62);
    const newY = Math.min(closedY, Math.max(0, startTransform + dy));
    sidebar.style.transform = `translateY(${newY}px)`;
    if (moved) e.preventDefault();
  }, { passive: false });

  document.addEventListener("touchend", function () {
    if (!dragging) return;
    dragging = false;
    sidebar.style.transition = "transform .3s ease";
    if (!moved) { sidebar.style.transform = ""; return; }
    const style = getComputedStyle(sidebar);
    const matrix = new DOMMatrix(style.transform);
    const currentY = matrix.m42;
    const height = sidebar.offsetHeight;
    suppressClick = true;
    setMobileSidebar(currentY < height * 0.38);
    sidebar.style.transform = "";
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      setMobileSidebar(false);
      closeMobile();
    }
  });

  window.addEventListener("resize", () => {
    if (!isMobileMapLayout()) setMobileSidebar(false);
    if (window.map) window.setTimeout(() => window.map.invalidateSize(), 80);
  });

  setMobileSidebar(false);
}

window.openScan = openScan;
