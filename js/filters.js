// Состояние фильтров
let state = {};
// Русская сортировка для алфавитных списков фильтров (е/ё и регистр не мешают)
const RU_COLLATOR = new Intl.Collator("ru", { sensitivity: "base", numeric: true });
let searchQuery = "";
let expanded = {};
const searchableFilters = new Set(["buildingType", "registrationPlace", "servicePlace"]);
const filterQueries = new Map();
let databaseMapFilter = null;
function matchesDatabaseMapFilter(item) {
  return !databaseMapFilter || databaseMapFilter.ids.has(Number(item.id));
}

function clearDatabaseMapFilter() {
  databaseMapFilter = null;
  window.historicVectorLayer?.setSelectedStreet(null);
  if (typeof closeSelected === "function") closeSelected();
  update();
}

function applyDatabaseMapFilter(ids, description, question, options = {}) {
  const known = new Set(allData.map(item => Number(item.id)));
  const selected = new Set(ids.map(Number).filter(id => known.has(id)));
  if (!selected.size) return false;
  // Open the exact answer set; previous sidebar filters must not hide its records.
  clearSharedTableConditions();
  FILTERS.forEach(f => state[f.key].clear());
  filterQueries.clear();
  searchQuery = "";
  areaRange = { min: AREA_MIN, max: AREA_MAX };
  const searchInput = document.getElementById("searchInput");
  if (searchInput) searchInput.value = "";
  const searchClear = document.getElementById("searchClear");
  if (searchClear) searchClear.classList.remove("show");
  const searchResults = document.getElementById("searchResults");
  if (searchResults) searchResults.classList.remove("show");
  databaseMapFilter = { ids: selected, description, question, kind: options.kind || 'database', streetId: options.streetId ?? null };
  window.historicVectorLayer?.setSelectedStreet(databaseMapFilter.streetId);
  if (typeof closeSelected === "function") closeSelected();
  update();
  return true;
}

function renderDatabaseMapFilter(filtered) {
  const banner = document.getElementById("databaseMapBanner");
  if (!banner) return;
  banner.hidden = !databaseMapFilter;
  document.getElementById("page-map").classList.toggle("has-database-filter", Boolean(databaseMapFilter));
  if (!databaseMapFilter) return;
  const isStreet = databaseMapFilter.kind === 'street';
  document.getElementById("databaseMapOrigin").textContent = isStreet ? 'Улица на карте' : 'Поиск в базе';
  const back = document.getElementById("databaseMapBack");
  if (back) back.hidden = isStreet;
  document.getElementById("databaseMapAll").textContent = isStreet ? 'Все усадьбы улицы' : 'Вся выборка';
  document.getElementById("databaseMapClear").setAttribute('aria-label', isStreet ? 'Убрать фильтр улицы' : 'Убрать фильтр поиска в базе');
  document.getElementById("databaseMapDescription").textContent = databaseMapFilter.description;
  document.getElementById("databaseMapQuestion").textContent = databaseMapFilter.question;
  const mapped = filtered.filter(item => item.lat && item.lng).length;
  document.getElementById("databaseMapCount").textContent = `На карте ${mapped.toLocaleString("ru-RU")} из ${databaseMapFilter.ids.size.toLocaleString("ru-RU")} усадеб`;
}

// Map controls work independently of the optional question assistant.
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('databaseMapClear')?.addEventListener('click', clearDatabaseMapFilter);
  document.getElementById('databaseMapAll')?.addEventListener('click', () => {
    if (databaseMapFilter?.kind !== 'street') return;
    const selection = databaseMapFilter;
    applyDatabaseMapFilter([...selection.ids], selection.description, selection.question, {kind: 'street', streetId: selection.streetId});
    fitToEstates(16, true);
  });
});
let AREA_MIN = 1;
let AREA_MAX = 2;
let areaRange = { min: AREA_MIN, max: AREA_MAX };
function refreshAreaBounds() {
  const values = allData.map(item => Number(item.area_sazh)).filter(value => Number.isFinite(value) && value > 0);
  AREA_MIN = values.length ? Math.max(1, Math.floor(Math.min(...values))) : 1;
  AREA_MAX = values.length ? Math.max(AREA_MIN + 1, Math.ceil(Math.max(...values))) : 2;
  areaRange = { min: AREA_MIN, max: AREA_MAX };
}

function areaRangeActive() {
  return areaRange.min > AREA_MIN || areaRange.max < AREA_MAX;
}

function matchesArea(item) {
  if (!areaRangeActive()) return true;
  const value = Number(item.area_sazh);
  return Number.isFinite(value) && value > 0 && value >= areaRange.min && value <= areaRange.max;
}

function areaToPosition(value) {
  return Math.round(Math.log(value / AREA_MIN) / Math.log(AREA_MAX / AREA_MIN) * 1000);
}

function positionToArea(position) {
  return Math.round(AREA_MIN * Math.pow(AREA_MAX / AREA_MIN, position / 1000));
}

const HIDDEN_FILTER_VALUES = {
  servicePlace: new Set(["Третья часть"]),
  registrationPlace: new Set(["Место приписки"])
};

// Инициализация состояния фильтров
function initFiltersState() {
  FILTERS.forEach(f => {
    state[f.key] = new Set();
  });
}

// Получение отфильтрованных данных
function mapBaseRows() {
  return allData.filter(item => matchesDatabaseMapFilter(item) && matchesArea(item) &&
    (!tableState.onlyMarked || mapGroupSelection.has(Number(item.id))) &&
    (!searchQuery || matchesSearch(item, searchQuery)));
}

function mapSearchCandidates() {
  return EstateTable.select(mapBaseRows(), { ...tableState, query: '', city: '' });
}

function matchesSidebar(item) {
  return FILTERS.every(f => !state[f.key].size || state[f.key].has(item[f.key]));
}

function getFiltered(candidates = mapSearchCandidates()) {
  return candidates.filter(matchesSidebar);
}

// Получение кросс-статистики
function getCrossCounts(candidates) {
  const keys = [...new Set(FILTERS.map(f => f.key))];
  const active = keys.filter(key => state[key].size);
  const counts = Object.create(null);
  for (const key of keys) counts[key] = Object.create(null);
  // A row missing one filter contributes only to that filter's alternatives.
  rows: for (const item of candidates) {
    let missed = null;
    for (const key of active) {
      if (state[key].has(item[key])) continue;
      if (missed !== null) continue rows;
      missed = key;
    }
    for (const key of keys) {
      if (missed !== null && missed !== key) continue;
      const column = counts[key], value = item[key];
      column[value] = (column[value] || 0) + 1;
    }
  }
  return counts;
}

// Переключение фильтра
function toggle(key, value) {
  const selecting = !state[key].has(value);
  if (!selecting) {
    state[key].delete(value);
  } else {
    state[key].add(value);
  }
  if (typeof update === 'function') update();
  if (selecting && key === "settlement" && state.settlement.size === 1 && typeof flyToSettlement === "function") {
    flyToSettlement(value);
  } else if (typeof zoomToSelection === "function") {
    // Приближаем карту к получившейся выборке (при снятии последнего фильтра — ко всем усадьбам)
    zoomToSelection();
  }
}

// Сброс всех фильтров
function resetAllFilters() {
  clearSharedTableConditions();
  databaseMapFilter = null;
  window.historicVectorLayer?.setSelectedStreet(null);
  if (typeof closeSelected === "function") closeSelected();
  FILTERS.forEach(f => {
    state[f.key].clear();
  });
  searchQuery = "";
  expanded = {};
  filterQueries.clear();
  areaRange = { min: AREA_MIN, max: AREA_MAX };
  const searchInput = document.getElementById("searchInput");
  if (searchInput) searchInput.value = "";
  document.getElementById("searchClear")?.classList.remove("show");
  if (typeof update === 'function') update();
}

function attachFilterSearch(section, cfg, limit) {
  const title = section.querySelector(".filter-title");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "filter-find";
  button.setAttribute("aria-label", "Поиск по фильтру «" + cfg.title + "»");
  button.innerHTML = '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M12.5 12.5 18 18"/></svg>';
  const label = document.createElement("span");
  label.className = "filter-name";
  label.append(title.firstChild);
  title.prepend(label);
  title.classList.add("searchable-title");
  const input = document.createElement("input");
  input.type = "search";
  input.className = "filter-query";
  input.id = "find-" + cfg.key;
  input.placeholder = "Найти…";
  input.setAttribute("aria-label", cfg.title);
  button.setAttribute("aria-controls", input.id);
  input.value = filterQueries.get(cfg.key) || "";
  title.append(input, button);
  const empty = document.createElement("div");
  empty.className = "filter-empty";
  empty.setAttribute("role", "status");
  empty.textContent = "Ничего не найдено";
  section.append(empty);
  const options = section.querySelectorAll(".filter-option");
  const more = section.querySelector(".filter-expand");
  function refresh() {
    const previousHeight = section.offsetHeight;
    input.hidden = !filterQueries.has(cfg.key);
    button.setAttribute("aria-expanded", String(!input.hidden));
    const query = normalizeMapSearch(input.value);
    const tokens = query.split(" ");
    let visible = 0;
    options.forEach((option, i) => {
      const label = normalizeMapSearch(option.dataset.val);
      option.hidden = query ? !tokens.every(t => label.includes(t)) : !!more && i >= limit;
      if (!option.hidden) visible++;
    });
    empty.hidden = visible > 0;
    if (more) more.hidden = !!query;
    if (previousHeight) animateListHeight(section, previousHeight);
  }
  button.onclick = () => {
    if (input.hidden) filterQueries.set(cfg.key, "");
    else {
      filterQueries.delete(cfg.key);
      input.value = "";
    }
    refresh();
    (input.hidden ? button : input).focus();
  };
  input.oninput = () => {
    filterQueries.set(cfg.key, input.value);
    refresh();
  };
  input.onkeydown = e => {
    if (e.key === "Escape") {
      e.preventDefault();
      button.click();
    }
  };
  refresh();
}

// Рендер фильтров
function renderFilters(candidates = mapSearchCandidates()) {
  const container = document.getElementById("filtersContainer");
  if (!container) return;
  container.innerHTML = "";

  const counts = getCrossCounts(candidates);
  FILTERS.forEach(cfg => {
    const title = cfg.title;
    const cross = counts[cfg.key];
    const vals = [];
    const seen = new Set();
    const hiddenValues = cfg.hiddenValues ? new Set(cfg.hiddenValues) : HIDDEN_FILTER_VALUES[cfg.key];
    allData.forEach(d => {
      if (d[cfg.key] && !hiddenValues?.has(d[cfg.key]) && !seen.has(d[cfg.key])) {
        seen.add(d[cfg.key]);
        vals.push(d[cfg.key]);
      }
    });
    if (cfg.sort === "alpha") {
      // Алфавитный порядок (задаётся в data.js: "sort": "alpha")
      vals.sort((a, b) => RU_COLLATOR.compare(formatNum(a) || String(a), formatNum(b) || String(b)));
    } else {
      vals.sort((a, b) => (cross[b] || 0) - (cross[a] || 0));
    }
    if (!vals.length) return;

    const activeN = state[cfg.key].size;
    const limit = cfg.limit || Infinity;
    const isExp = expanded[cfg.key];
    const searchable = searchableFilters.has(cfg.key);
    const show = isExp || searchable ? vals : vals.slice(0, limit);

    const div = document.createElement("div");
    div.className = "filter-section";
    div.dataset.filterKey = cfg.key;
    let h = `<div class="filter-title">${esc(title)}${activeN ? `<span class="filter-count">${activeN}</span>` : ""}</div>`;
    if (cfg.inline) h += '<div class="filter-row">';

    show.forEach(v => {
      const cnt = cross[v] || 0;
      const isA = state[cfg.key].has(v);
      const dis = cnt === 0 && !isA;
      const color = cfg.key === "soslovie" ? getSoslovieColor({ soslovie: v })
        : cfg.key === "sex" ? getSexColor({ sex: v }) : "";
      const swatch = color ? `<span class="filter-swatch" style="background:${esc(color)}"></span>` : "";
      // Отображаемое значение — без .0 для числовых номеров
      const displayV = formatNum(v) || v;
      h += `<button type="button" class="filter-option${isA ? " active" : ""}${dis ? " disabled" : ""}" data-key="${esc(cfg.key)}" data-val="${esc(v)}" aria-pressed="${isA}"${dis ? " disabled" : ""}>
              <span class="cb" aria-hidden="true">${isA ? "✓" : ""}</span>
              ${swatch}
              <span>${esc(displayV)}</span>
              <span class="fb">${cnt}</span>
            </button>`;
    });

    if (cfg.inline) h += "</div>";
    if (vals.length > limit && !isExp) {
      h += `<button type="button" class="filter-expand" data-key="${esc(cfg.key)}">Ещё ${vals.length - limit} ▾</button>`;
    }
    div.innerHTML = h;
    if (searchable) attachFilterSearch(div, cfg, limit);
    container.appendChild(div);
    if (cfg.key === "sex" && publicSite?.areaFilter !== false) renderAreaFilter(container);
  });

  if (publicSite?.areaFilter !== false && !container.querySelector(".area-filter")) renderAreaFilter(container);

  // Обработчики событий
  container.onclick = function (e) {
    const opt = e.target.closest(".filter-option");
    if (opt) {
      toggle(opt.dataset.key, opt.dataset.val);
      return;
    }
    const exp = e.target.closest(".filter-expand");
    if (exp) {
      const height = exp.closest(".filter-section").offsetHeight;
      expanded[exp.dataset.key] = true;
      renderFilters();
      const section = container.querySelector(`[data-filter-key="${CSS.escape(exp.dataset.key)}"]`);
      if (section) animateListHeight(section, height);
    }
  };
}

function renderAreaFilter(container) {
  const section = document.createElement("div");
  section.className = "filter-section area-filter";
  section.innerHTML = `<div class="filter-title">${esc(publicSite?.areaFilterTitle || "Площадь усадьбы")} <span>саж²</span></div>
    <div class="area-inputs">
      <label><span>От</span><input type="number" inputmode="numeric" min="${AREA_MIN}" max="${AREA_MAX}" step="1" value="${areaRange.min}" data-bound="min" aria-label="Площадь от, квадратных саженей"></label>
      <label><span>До</span><input type="number" inputmode="numeric" min="${AREA_MIN}" max="${AREA_MAX}" step="1" value="${areaRange.max}" data-bound="max" aria-label="Площадь до, квадратных саженей"></label>
    </div>
    <div class="area-range-track" style="--range-start:${areaToPosition(areaRange.min) / 10}%;--range-end:${areaToPosition(areaRange.max) / 10}%">
      <input type="range" min="0" max="1000" value="${areaToPosition(areaRange.min)}" data-bound="min" aria-label="Минимальная площадь усадьбы">
      <input type="range" min="0" max="1000" value="${areaToPosition(areaRange.max)}" data-bound="max" aria-label="Максимальная площадь усадьбы">
    </div>`;
  container.appendChild(section);

  const numbers = section.querySelectorAll('input[type="number"]');
  const sliders = section.querySelectorAll('input[type="range"]');
  const track = section.querySelector(".area-range-track");
  function setBound(bound, value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    const bounded = Math.min(AREA_MAX, Math.max(AREA_MIN, Math.round(parsed)));
    areaRange[bound] = bound === "min" ? Math.min(bounded, areaRange.max) : Math.max(bounded, areaRange.min);
    numbers[0].value = areaRange.min;
    numbers[1].value = areaRange.max;
    sliders[0].value = areaToPosition(areaRange.min);
    sliders[1].value = areaToPosition(areaRange.max);
    track.style.setProperty("--range-start", `${areaToPosition(areaRange.min) / 10}%`);
    track.style.setProperty("--range-end", `${areaToPosition(areaRange.max) / 10}%`);
  }
  numbers.forEach(input => input.addEventListener("change", () => {
    setBound(input.dataset.bound, input.value);
    update();
    zoomToSelection();
  }));
  sliders.forEach(input => {
    input.addEventListener("input", () => setBound(input.dataset.bound, positionToArea(Number(input.value))));
    input.addEventListener("change", () => { update(); zoomToSelection(); });
  });
}

function sidebarTags() {
  const tags = [];
  FILTERS.forEach(f => {
    state[f.key].forEach(v => {
      tags.push({ key: f.key, val: v });
    });
  });
  if (searchQuery) tags.push({ key: "search", val: searchQuery });
  if (areaRangeActive()) tags.push({ key: "area", val: `${areaRange.min}–${areaRange.max} саж²` });
  if (databaseMapFilter) tags.push({ key: "database", val: databaseMapFilter.kind === 'street' ? databaseMapFilter.description : "Поиск в базе" });

  return tags;
}

function renderActiveTags() {
  const tags = sidebarTags();
  for (const [key] of tableState.filters) {
    tags.push({ key: "attribute", attr: key, val: EstateTable.columns.find(c => c.key === key).label });
  }
  const activeBar = document.getElementById("activeBar");
  if (activeBar) {
    activeBar.className = "active-bar" + (tags.length ? " show" : "");
  }

  const container = document.getElementById("activeTags");
  if (!container) return;
  container.innerHTML = "";

  tags.forEach(t => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tag";
    const label = t.key === "search" ? `«${t.val}»` : t.key === "area" ? t.val : (formatNum(t.val) || t.val);
    button.textContent = label + " ×";
    button.setAttribute("aria-label", `Убрать фильтр ${label}`);
    button.onclick = () => removeSidebarTag(t);
    container.appendChild(button);
  });
}

function removeSidebarTag(t) {
  if (t.key === "attribute") {
    tableState.filters.delete(t.attr);
    update();
    zoomToSelection();
  } else if (t.key === "database") {
    clearDatabaseMapFilter();
  } else if (t.key === "search") {
    clearSearch();
  } else if (t.key === "area") {
    areaRange = { min: AREA_MIN, max: AREA_MAX };
    update();
    zoomToSelection();
  } else {
    toggle(t.key, t.val);
  }
}
