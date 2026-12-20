// Вспомогательные функции

function motionAllowed() {
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

const resultTransitions = new WeakMap();
function softenResults(element) {
  if (!element?.animate || !motionAllowed() || !element.clientHeight) return;
  // Don't restart the fade for every keystroke during fast typing.
  if (resultTransitions.get(element)?.playState === "running") return;
  resultTransitions.set(element, element.animate([{ opacity: .78 }, { opacity: 1 }],
    { duration: 180, easing: "ease-out" }));
}

function animateListHeight(section, from) {
  if (!section.animate || !motionAllowed()) return;
  resultTransitions.get(section)?.cancel();
  const to = section.offsetHeight;
  if (from === to) return;
  resultTransitions.set(section, section.animate([
    { height: from + "px", overflow: "clip" },
    { height: to + "px", overflow: "clip" }
  ], { duration: 180, easing: "cubic-bezier(.2,.7,.25,1)" }));
}

// Экранирование HTML
function esc(s) {
  if (s === undefined || s === null) return '';
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Единый формат архивного шифра для отображения в интерфейсе.
function formatArchiveSource(source) {
  const value = String(source || "").trim();
  if (!value) return "";
  return /^ГАСО(?:\.|\s)/i.test(value) ? value : `ГАСО. ${value}`;
}

function formatNum(num) {
  if (num === undefined || num === null || num === "") return "";
  const n = parseFloat(num);
  return Number.isNaN(n) ? String(num) : String(Math.round(n));
}

// Скачивание CSV
/* function downloadCSV(settlement) {
  let data = settlement ? allData.filter(d => d.settlement === settlement) : allData;
  const keys = ["id", "num", "settlement", "street", "buildingType", "surname", "name", "patronymic", "soslovie", "familyStatus", "sex", "serviceType", "rank", "position", "servicePlace", "registrationPlace", "area_sazh", "source", "scanUrl", "lat", "lng"];
  const headers = ["ID", "Номер", "Поселение", "Улица", "Тип постройки", "Фамилия", "Имя", "Отчество", "Сословие", "Семейное положение", "Пол", "Род службы", "Чин", "Должность", "Место службы", "Место приписки", "Площадь (саж.)", "Источник", "Скан", "Широта", "Долгота"];
  
  let csv = "\uFEFF" + headers.join(";") + "\n";
  data.forEach(d => {
    csv += keys.map(k => {
      let v = d[k] || "";
      return '"' + String(v).replace(/"/g, '""') + '"';
    }).join(";") + "\n";
  });
  
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = (settlement || "full_dataset") + "_ekb_1809.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
} */

// Закрытие мобильного меню
function closeMobile() {
  const menu = document.getElementById("mobileMenu");
  if (menu) menu.classList.remove("show");
  if (menu) menu.setAttribute("aria-hidden", "true");
  const burger = document.getElementById("burgerBtn");
  if (burger) {
    burger.setAttribute("aria-expanded", "false");
    burger.setAttribute("aria-label", "Открыть меню");
  }
  document.body.classList.remove("mobile-menu-open");
  document.querySelectorAll(".page").forEach(page => page.removeAttribute("inert"));
}

// Очистка поиска
function clearSearch() {
  const searchInput = document.getElementById("searchInput");
  searchQuery = "";
  document.getElementById("searchClear")?.classList.remove("show");
  if (searchInput) {
    searchInput.value = "";
    // Закрываем выпадающий список результатов поиска
    if (typeof showSearchResults === 'function') showSearchResults("");
  }
  if (typeof update === 'function') update();
}

// Очистка всех фильтров
function clearAll() {
  resetAllFilters();
  if (typeof zoomToSelection === 'function') zoomToSelection();
}

// Фокус на объекте
function focusOnItem(id, keepMapGroup = false) {
  const item = allData.find(d => d.id === id);
  if (!item || !item.lat || !item.lng) return;
  const mapPage = document.getElementById("page-map");
  const mapNav = document.querySelector('.nav-item[data-page="map"]');
  if (mapNav && mapPage && !mapPage.classList.contains("active")) mapNav.click();
  if (window.map && window.map.flyTo) {
    const zoom = 17;
    const shift = mapTableInset() * 180 / (256 * 2 ** zoom);
    window.map.flyTo([item.lat, item.lng - shift], zoom, { duration: 1 });
  }
  if (!keepMapGroup) setMapEstateSelection(item.id);
  if (typeof showSelected === 'function') showSelected(item);
  
  const searchResults = document.getElementById("searchResults");
  if (searchResults) searchResults.className = "search-results";
}
function normalizeMapSearch(value) {
  return String(value ?? "").toLowerCase().replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function matchesSearch(item, query) {
  if (!query) return true;
  const tokens = normalizeMapSearch(query).split(" ");
  const number = formatNum(item.num);
  if (tokens.some(t => t === "ул" || t === "улица")) {
    const street = normalizeMapSearch(item.street);
    return !!street && tokens.every(t => t === "ул" || t === "улица" ||
      street.includes(t) || number === t);
  }
  const full = normalizeMapSearch([item.surname, item.name, item.patronymic, item.settlement,
    number, item.street, item.buildingType, item.soslovie, item.rank, item.registrationPlace,
    item.servicePlace, item.position, item.sex, item.serviceType, item.familyStatus, item.area_sazh,
    item.source, item.notes, item.lat, item.lng, item.scanUrl, item.id,
    ...Object.values(item.extra || {}), ...Object.values(item.sourceData || {})].join(" "));
  return tokens.every(t => full.includes(t));
}
