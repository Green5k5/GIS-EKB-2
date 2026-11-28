import { button, el, escapeHtml, field, formatNumber, glyph, loadEditorStyles, searchBox, selectInput, textInput } from "./editor-dom.js?v=virtual-rows";

export const jsonRecordFields = ["extra", "sourceData"];
export const numericRecordFields = ["area_sazh", "lat", "lng"];
const extraColumns = [
  ["rankClass", "Ранг согласно табели", true],
  ["spouseSurname", "Фамилия супруга"],
  ["spouseName", "Имя супруга"],
  ["spousePatronymic", "Отчество супруга"],
  ["nobility", "Дворянство"],
  ["serviceStatus", "Статус мужчины"],
  ["awards", "Сведения о награждениях"],
  ["institutionType", "Род институции"],
  ["institutionName", "Название институции"],
  ["arshin", "Аршин"],
  ["quarter", "Четверть"],
].map(([key, label, visible = false]) => ({ key, label, visible, numeric: false }));
const sourceRowColumn = { key: "sourceRowNumber", label: "Порядковый номер строки в таблице", numeric: false };
const columns = EstateTable.columns.flatMap(column => column.key === "rank" ? [column, extraColumns[0]] : [column])
  .concat(extraColumns.slice(1), sourceRowColumn);
const columnsByKey = new Map(columns.map(column => [column.key, column]));
const extraByKey = new Map(extraColumns.map(column => [column.key, column.label]));
const headerKey = label => EstateTable.normalize(label).replace(/\s+/g, " ")
  .replace(/ \((?:если указано|действующий \/ отставной)\)$/, "");
const facetBatchSize = 100;
const rowHeight = 76;
const overscan = 8;
const columnWidths = { num: 72, owner: 228, street: 228, soslovie: 167, source: 200, map: 76 };

function draftObject(value, original) {
  if (typeof value !== "string") return value ?? original;
  try {
    return JSON.parse(value) || {};
  } catch {
    return original;
  }
}

export function withExtraColumns(record, draft) {
  const sourceData = draftObject(draft?.sourceData, record.sourceData);
  const extraData = draftObject(draft?.extra, record.extra);
  const source = new Map(Object.entries(sourceData || {}).map(([label, value]) => [headerKey(label), value]));
  const extra = new Map(Object.entries(extraData || {}).map(([label, value]) => [headerKey(label), value]));
  const fields = Object.fromEntries(extraColumns.map(({ key, label }) => {
    const header = headerKey(label);
    return [key, extra.get(header) ?? source.get(header) ?? ""];
  }));
  return { ...record, ...fields, sourceRowNumber: source.get(headerKey(sourceRowColumn.label)) ?? "", ...draft };
}

export function mergeExtraColumnEdits(changes, originalExtra) {
  let extra;
  for (const [key, value] of Object.entries(changes)) {
    const label = extraByKey.get(key);
    if (!label) continue;
    extra ??= { ...(changes.extra ?? originalExtra) };
    const header = headerKey(label);
    const aliases = Object.keys(extra).filter(existing => headerKey(existing) === header);
    const storedLabel = aliases[0] ?? label;
    for (const alias of aliases) delete extra[alias];
    // An empty override also clears a value present in the original workbook data.
    extra[storedLabel] = value;
    delete changes[key];
  }
  if (extra) changes.extra = extra;
  return changes;
}

export const columnLabel = key => columnsByKey.get(key)?.label || key;
export const isExtraColumn = key => extraByKey.has(key);
export const recordFieldLabel = key => key === "settlementId" ? "Поселение" : columnLabel(key);

export function recordFieldText(key, value) {
  if (jsonRecordFields.includes(key) && typeof value !== "string") return JSON.stringify(value ?? {}, null, 2);
  return String(value ?? "");
}

const defaultColumns = () => new Set(columns.filter(column => column.visible).map(column => column.key));

function columnFields(key) {
  if (key === "id" || key === sourceRowColumn.key) return [];
  if (key === "owner") return ["surname", "name", "patronymic"];
  return [key === "settlement" ? "settlementId" : key];
}
const fieldsByColumn = new Map(columns.map(column => [column.key, columnFields(column.key)]));

function cellText(record, column) {
  const { key, numeric } = column;
  const value = jsonRecordFields.includes(key) && typeof record[key] === "string"
    ? record[key] : EstateTable.value(record, key);
  if (numeric) {
    const number = EstateTable.number(value);
    return number == null ? "—" : formatNumber(number);
  }
  return key === "scanUrl" && value ? "Ссылка на скан" : String(value ?? "") || "—";
}

export function changedEstateColumns(record, previous, changes = {}) {
  const keys = new Set(Object.keys(changes || {}));
  if (keys.has("added")) {
    for (const column of columns) if (cellText(record, column) !== "—") keys.add(column.key);
  }
  if (fieldsByColumn.get("owner").some(key => keys.has(key))) keys.add("owner");
  if (keys.has("settlementId")) keys.add("settlement");
  if (["plotId", "geometry", "lat", "lng"].some(key => keys.has(key)) || (keys.has("added") && record.plotId)) keys.add("map");
  if (keys.has("extra") || keys.has("sourceData")) {
    for (const { key } of [...extraColumns, sourceRowColumn]) {
      if (recordFieldText(key, record[key]) !== recordFieldText(key, previous[key])) keys.add(key);
    }
  }
  return keys;
}

export function createEstatePreview(host) {
  const shadow = host.attachShadow({ mode: "open" });
  const styled = loadEditorStyles(shadow);
  const block = el("div", "editor-table estate-preview");
  const wrap = el("div", "ds-table-wrap");
  wrap.tabIndex = 0;
  wrap.setAttribute("aria-label", "Таблица изменений усадеб");
  const table = el("table", "ds-table");
  table.id = "dsTable";
  const head = table.createTHead();
  const body = table.createTBody();
  wrap.append(table);
  const dialog = el("dialog", "estate-change-dialog");
  const title = el("h4");
  title.id = "estate-change-title";
  dialog.setAttribute("aria-labelledby", title.id);
  const values = el("dl");
  const beforeText = el("dd");
  const afterText = el("dd");
  values.append(el("dt", "", "Было"), beforeText, el("dt", "", "Станет"), afterText);
  const close = el("form");
  close.method = "dialog";
  const closeButton = button("Закрыть", null, { className: "editor-primary" });
  closeButton.type = "submit";
  close.append(closeButton);
  dialog.append(title, values, close);
  block.append(wrap, dialog);
  shadow.append(block);

  const map = { key: "map", label: "Карта" };
  const optional = [
    { key: "sourceKey", label: "Ключ строки источника" },
    { key: "issues", label: "Предупреждения" },
  ];
  const previewColumns = [...columns, ...optional, map];
  let shown = [], rows = [];

  const description = (record, column) => {
    if (column.key === "scanUrl") return record.scanUrl || "—";
    if (column.key === "map") return record.geometry || (record.plotId ? "Есть контур" : "—");
    if (column.key === "issues") return record.issues?.map(issue => issue.message).join(" · ") || "—";
    return cellText(record, column);
  };

  body.onclick = event => {
    const control = event.target.closest("[data-preview-column]");
    if (!control) return;
    const { before, after } = rows[Number(control.closest("tr").dataset.previewRow)];
    const column = shown[Number(control.dataset.previewColumn)];
    title.textContent = `Усадьба № ${after.num} · ${column.label}`;
    beforeText.textContent = description(before, column);
    afterText.textContent = description(after, column);
    dialog.showModal();
  };

  function setRecords(records, settlements) {
    const names = new Map(settlements.map(({ id, name }) => [id, name]));
    const changed = new Set();
    rows = records.map(({ status, row, changes }, index) => {
      const added = status === "created";
      const settlement = names.get(row.settlementId) || row.settlementId;
      const previous = added ? {} : { ...row, extra: { ...row.extra }, sourceData: { ...row.sourceData } };
      const current = { ...row, settlement };
      const fields = added ? { added: true } : {};
      for (const [field, header, old, next] of changes) {
        fields[field] = true;
        if (header !== null) {
          if (added) continue;
          if (old == null) delete previous[field][header];
          else previous[field][header] = old;
        } else if (field === "geometry") {
          previous.geometry = old || "—";
          current.geometry = next;
        } else if (!added) {
          previous[field] = field === "issues" ? old.map(message => ({ message })) : old;
        }
      }
      if (!added) previous.settlement = names.get(previous.settlementId) || previous.settlementId;
      const before = withExtraColumns(previous), after = withExtraColumns(current);
      const highlights = changedEstateColumns(after, before, fields);
      for (const key of highlights) changed.add(key);
      return { index, before, after, highlights, searchText: EstateTable.normalize(`№ ${row.num} · ${settlement}`) };
    });
    const aliases = new Set(fieldsByColumn.get("owner"));
    shown = previewColumns.filter(column => column.visible || column.key === "map" ||
      (column.key !== "id" && !aliases.has(column.key) && changed.has(column.key)));
    head.innerHTML = `<tr>${shown.map(({ key, label }) => `<th data-column="${key}" scope="col">
      <div class="table-heading"><span>${escapeHtml(key === "num" ? "№" : label)}</span></div></th>`).join("")}</tr>`;
  }

  function render(query) {
    const needle = EstateTable.normalize(query);
    body.innerHTML = rows.filter(row => row.searchText.includes(needle)).map(({ index, after, highlights }) =>
      `<tr data-preview-row="${index}">${shown.map((column, i) => {
        const text = escapeHtml(column.key === "scanUrl" ? cellText(after, column) : description(after, column));
        const marked = highlights.has(column.key);
        return `<td data-column="${column.key}" class="${column.numeric ? "table-number " : ""}${marked ? "is-dirty" : ""}">
          ${marked ? `<button type="button" class="editor-button editor-cell" data-preview-column="${i}" aria-label="${escapeHtml(column.label)}, ${text}. Сравнить значения"><span>${text}</span></button>`
            : `<div class="editor-cell"><span>${text}</span></div>`}</td>`;
      }).join("")}</tr>`).join("") || `<tr><td colspan="${shown.length || 1}" class="table-empty">Нет подходящих изменений усадеб.</td></tr>`;
    wrap.scrollTo(0, 0);
  }
  return { styled, setRecords, render };
}

export function createEstateEditor({ getSnapshot, getRecords, getRecord, getChanges, getHighlights, isChanged, changeRecord, changeRecords, openRecord }) {
  let query = "", city = "", sort = null, filterColumn = null, activeCell, searchTimer;
  let visibleCount = 0, recordCount = 0, renderedView, rowFrame;
  let visibleColumns = defaultColumns();
  const renderedRows = new Map();
  const filters = new Map();
  const block = el("section", "estate-table-section editor-table");
  const toolbar = el("div", "editor-table-toolbar");
  const cities = el("div", "table-city-tabs");
  const filterBar = el("div", "editor-table-filterbar");
  const facetsPanel = el("div", "editor-facets");
  const picker = el("details", "table-columns editor-columns");
  const pickerLabel = el("summary");
  const choices = el("div");
  choices.id = "tableColumnChoices";
  picker.append(pickerLabel, choices);
  const search = searchBox("Поиск по усадьбам", "", value => {
    query = value;
    replaceResult.textContent = "";
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { if (block.isConnected) draw(); }, 120);
  });
  const find = search.querySelector("input");
  const replacePanel = el("div", "editor-replace");
  replacePanel.id = "editor-replace";
  replacePanel.hidden = true;
  const mode = selectInput("Режим поиска", [["search", "Поиск"], ["replace", "Поиск и замена"]], "search");
  mode.setAttribute("aria-controls", replacePanel.id);
  mode.onchange = updateSearchMode;
  const searchTools = el("div", "editor-search-tools");
  searchTools.append(mode, search);
  const changedOnly = el("input");
  changedOnly.type = "checkbox";
  changedOnly.onchange = () => draw();
  const changedLabel = el("label", "editor-changed-filter");
  changedLabel.append(changedOnly, " Только изменённые");
  const replacement = textInput("Заменить на", "", { placeholder: "Пустое поле удалит найденное" });
  const columnPicker = selectInput("Где искать", [], "");
  const scopePicker = selectInput("Охват замены", [["all", "Весь реестр"], ["selection", "Текущая выборка"]], "all");
  const whole = el("input");
  const matchCase = el("input");
  whole.type = matchCase.type = "checkbox";
  whole.checked = true;
  const wholeLabel = el("label");
  wholeLabel.append(whole, " Ячейка целиком");
  const caseLabel = el("label");
  caseLabel.append(matchCase, " Учитывать регистр");
  const replaceFields = el("div", "editor-replace-fields");
  replaceFields.append(field("Заменить на", replacement),
    field("Столбец", columnPicker), field("Усадьбы", scopePicker));
  const replaceOptions = el("div", "editor-replace-options");
  replaceOptions.append(wholeLabel, caseLabel);
  const replaceSummary = el("p", "editor-replace-summary");
  replaceSummary.setAttribute("role", "status");
  const replaceExamples = el("ul", "editor-replace-examples");
  const replaceResult = el("p", "editor-replace-result");
  replaceResult.setAttribute("role", "status");
  const replaceAll = button("Заменить всё", applyReplacement, { className: "editor-primary" });
  const replaceFooter = el("div", "editor-replace-footer");
  replaceFooter.append(replaceSummary, replaceAll);
  replacePanel.append(replaceFields, replaceOptions, replaceExamples, replaceFooter, replaceResult);
  for (const input of [replacement, columnPicker, scopePicker, whole, matchCase]) input.oninput = () => {
    replaceResult.textContent = "";
    previewReplacement();
  };
  replacePanel.onkeydown = event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    mode.value = "search";
    updateSearchMode();
    mode.focus();
  };
  toolbar.append(searchTools, cities, changedLabel, picker);
  const wrap = el("div", "ds-table-wrap");
  wrap.tabIndex = 0;
  wrap.setAttribute("aria-label", "Редактируемая таблица усадеб");
  const table = el("table", "ds-table");
  table.id = "dsTable";
  table.classList.add("editor-virtual-table");
  table.style.setProperty("--editor-row-height", rowHeight + "px");
  const colgroup = el("colgroup");
  table.append(colgroup);
  const head = table.createTHead();
  const body = table.createTBody();
  const topSpacer = spacerRow(), bottomSpacer = spacerRow();
  const rowTemplate = document.createElement("template");
  const mapIcon = glyph("external").outerHTML;
  body.onclick = event => {
    const control = event.target.closest(".editor-cell, .editor-map-link");
    if (!control) return;
    const cell = control.closest("td");
    const id = Number(cell.parentElement.dataset.recordId);
    if (control.classList.contains("editor-map-link")) {
      openRecord(id);
      return;
    }
    const column = columnsByKey.get(cell.dataset.column);
    startCell(cell, getRecord(id), column, fieldsByColumn.get(column.key));
  };
  wrap.addEventListener("scroll", scheduleWindow, { passive: true });
  wrap.addEventListener("keydown", moveBetweenWindows);
  new ResizeObserver(scheduleWindow).observe(wrap);
  wrap.append(table);
  const range = el("p", "editor-table-count");
  range.setAttribute("role", "status");
  block.append(toolbar, replacePanel, filterBar, facetsPanel, wrap, range);

  const selection = records => ({
    scope: changedOnly.checked ? new Set(records.filter(record => isChanged(record.id)).map(record => record.id)) : null,
    query, city, sort, filters, columns,
  });
  const replaceColumns = columns.filter(column => columnFields(column.key).length === 1);
  const replaceFieldsByColumn = replaceColumns.map(column => [columnFields(column.key)[0], column.label]);
  const textKeys = replaceFieldsByColumn.map(([key]) => key)
    .filter(key => key !== "settlementId" && !numericRecordFields.includes(key) && !jsonRecordFields.includes(key));
  for (const [key, label] of [["", "Все текстовые столбцы"], ...replaceFieldsByColumn])
    columnPicker.add(new Option(label, key));

  function updateSearchMode() {
    finishCell();
    replacePanel.hidden = mode.value !== "replace";
    if (!replacePanel.hidden) previewReplacement();
  }

  function replacementPlan(records, rows) {
    const edits = [], examples = [];
    let cells = 0;
    if (!find.value.trim()) return { edits, examples, cells };
    const escaped = find.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const key = columnPicker.value;
    const exact = whole.checked || key === "settlementId";
    const pattern = new RegExp(exact ? "^" + escaped + "$" : escaped, matchCase.checked ? (exact ? "u" : "gu") : (exact ? "iu" : "giu"));
    const searchRows = scopePicker.value === "selection" ? rows : records;
    const keys = key ? [key] : textKeys;
    for (const record of searchRows) {
      const changes = {};
      for (const key of keys) {
        const before = key === "settlementId" ? String(record.settlement ?? "") : recordFieldText(key, record[key]);
        if (exact && pattern.exec(before)?.[0] !== before) continue;
        const after = before.replace(pattern, () => replacement.value);
        if (after === before) continue;
        const invalid = validateReplacement(key, after, record);
        if (invalid) return { error: `Усадьба № ${record.num}. ${invalid}` };
        const value = key === "settlementId"
          ? getSnapshot().settlements.find(item => [item.name, item.id].some(name => name.toLocaleLowerCase("ru") === after.trim().toLocaleLowerCase("ru"))).id
          : after;
        if (value === recordFieldText(key, record[key])) continue;
        changes[key] = value;
        cells++;
        if (examples.length < 3 && !examples.some(item => item.key === key && item.before === before && item.after === after))
          examples.push({ key, before, after });
      }
      if (Object.keys(changes).length) edits.push({ id: record.id, changes });
    }
    return { edits, examples, cells };
  }

  function validateReplacement(key, value, record) {
    if (key === "num" && !value.trim()) return "Номер усадьбы должен быть заполнен.";
    if (key === "settlementId" && !getSnapshot().settlements.some(item =>
      [item.name, item.id].some(name => name.toLocaleLowerCase("ru") === value.trim().toLocaleLowerCase("ru"))))
      return "В поле «Заменить на» укажите название существующего поселения.";
    if (jsonRecordFields.includes(key)) {
      try {
        const parsed = JSON.parse(value.trim() || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      } catch {
        return `После замены в поле «${recordFieldLabel(key)}» должен остаться корректный JSON-объект.`;
      }
    }
    if (numericRecordFields.includes(key)) {
      const number = EstateTable.number(value);
      const max = key === "lat" ? 90 : key === "lng" ? 180 : Infinity;
      const other = key === "lat" ? record.lng : record.lat;
      if ((value.trim() && (number == null || Math.abs(number) > max || (key === "area_sazh" && number < 0))) ||
          (key !== "area_sazh" && ((number == null) !== (EstateTable.number(other) == null))))
        return `Проверьте значение в поле «${recordFieldLabel(key)}».`;
    }
  }

  function previewReplacement(records = getRecords(), rows) {
    wholeLabel.hidden = columnPicker.value === "settlementId";
    const selectedRows = scopePicker.value === "selection" ? rows ?? EstateTable.select(records, selection(records)) : records;
    const plan = replacementPlan(records, selectedRows);
    replaceAll.disabled = !plan.cells;
    replaceSummary.classList.toggle("is-error", Boolean(plan.error));
    replaceSummary.textContent = plan.error || (!find.value.trim() ? "Введите значение для поиска."
      : plan.cells ? `Ячеек к изменению: ${formatNumber(plan.cells)} · Усадеб: ${formatNumber(plan.edits.length)}`
      : "По этим условиям замен нет.");
    replaceExamples.replaceChildren();
    for (const { key, before, after } of plan.examples || []) {
      const line = el("li");
      line.append(el("strong", "", recordFieldLabel(key)), el("del", "", before.slice(0, 100)),
        el("span", "", "→"), el("ins", "", after.slice(0, 100) || "(пусто)"));
      replaceExamples.append(line);
    }
    return plan;
  }

  function applyReplacement() {
    finishCell();
    const plan = previewReplacement();
    if (!plan.cells) return;
    changeRecords(plan.edits);
    draw(true);
    replaceResult.textContent = `Изменено в черновике: ${formatNumber(plan.cells)} ячеек. Нажмите «Сохранить», чтобы записать правки.`;
  }

  function updateToolbar() {
    const settlements = getSnapshot().settlements;
    if (!settlements.some(item => item.name === city)) city = "";
    cities.replaceChildren();
    for (const name of ["", ...settlements.map(item => item.name)]) {
      const filter = button(name || "Все поселения", () => {
        city = name;
        for (const item of cities.children) {
          const selected = item === filter;
          item.classList.toggle("active", selected);
          item.setAttribute("aria-pressed", String(selected));
        }
        draw();
      }, { className: name === city ? "active" : "" });
      filter.setAttribute("aria-pressed", String(name === city));
      cities.append(filter);
    }
    pickerLabel.replaceChildren(glyph("table"), el("span", "", "Столбцы · " + visibleColumns.size), glyph("chevron"));
    choices.replaceChildren();
    for (const column of columns) {
      const input = el("input");
      input.type = "checkbox";
      input.checked = visibleColumns.has(column.key);
      input.disabled = column.key === "num";
      input.onchange = () => {
        if (input.checked) visibleColumns.add(column.key);
        else {
          visibleColumns.delete(column.key);
          if (filterColumn === column.key) filterColumn = null;
        }
        pickerLabel.querySelector("span").textContent = "Столбцы · " + visibleColumns.size;
        draw(true);
      };
      const label = el("label");
      label.append(input, column.label);
      choices.append(label);
    }
  }

  function renderFacets(records, state) {
    facetsPanel.replaceChildren();
    const key = filterColumn;
    facetsPanel.hidden = !key;
    if (!key) return;
    const header = el("div", "editor-facets-header");
    const label = columnLabel(key);
    const close = () => {
      filterColumn = null;
      updateFacetPanel();
      head.querySelector(`[data-filter-column="${key}"]`)?.focus();
    };
    header.append(el("strong", "", label), button("Закрыть фильтр", close, { icon: "close", iconOnly: true, className: "editor-quiet" }));
    const footer = el("div", "editor-facets-footer");
    const apply = value => {
      if (EstateTable.active(value)) filters.set(key, value);
      else filters.delete(key);
      filterColumn = null;
      draw();
      head.querySelector(`[data-filter-column="${key}"]`)?.focus();
    };
    const reset = button("Сбросить", () => apply(null), { className: "editor-quiet" });
    if (columnsByKey.get(key).numeric) {
      const bounds = el("div", "editor-range-fields");
      const min = textInput("От", filters.get(key)?.min, { placeholder: "—" });
      const max = textInput("До", filters.get(key)?.max, { placeholder: "—" });
      min.inputMode = max.inputMode = "decimal";
      bounds.append(field("От", min), field("До", max));
      footer.append(reset, button("Применить", () => {
        for (const input of [min, max]) {
          input.setCustomValidity(input.value.trim() && EstateTable.number(input.value) == null ? "Введите число." : "");
          if (!input.reportValidity()) return;
        }
        max.setCustomValidity(min.value.trim() && max.value.trim() &&
          EstateTable.number(max.value) < EstateTable.number(min.value) ? "Верхняя граница меньше нижней." : "");
        if (!max.reportValidity()) return;
        apply({ values: null, min: min.value.trim(), max: max.value.trim() });
      }, { className: "editor-primary" }));
      facetsPanel.append(header, bounds, footer);
      return;
    }
    const facets = EstateTable.facets(records, { ...state, sort: null }, key);
    const selected = new Set(filters.get(key)?.values ?? facets.map(([value]) => value));
    const list = el("div", "editor-facet-values");
    const options = facets.map(([value, count]) => {
      const name = value || "(Пустые)";
      return { value, count, name, searchText: EstateTable.normalize(name) };
    });
    let matching = options, rendered = 0;
    const more = button("Показать ещё значения", appendValues, { className: "editor-quiet" });
    function appendValues() {
      const fragment = document.createDocumentFragment();
      const end = Math.min(rendered + facetBatchSize, matching.length);
      for (const { value, name, count } of matching.slice(rendered, end)) {
        const input = el("input");
        input.type = "checkbox";
        input.checked = selected.has(value);
        input.onchange = () => { if (input.checked) selected.add(value); else selected.delete(value); };
        const item = el("label", "editor-facet-option");
        item.append(input, el("span", "", name), el("small", "", formatNumber(count)));
        fragment.append(item);
      }
      const firstNew = fragment.firstElementChild;
      list.append(fragment);
      if (rendered && firstNew) firstNew.querySelector("input").focus();
      rendered = end;
      more.hidden = rendered >= matching.length;
    }
    const renderValues = query => {
      const needle = EstateTable.normalize(query);
      matching = needle ? options.filter(option => option.searchText.includes(needle)) : options;
      rendered = 0;
      list.replaceChildren();
      if (matching.length) appendValues();
      else {
        list.append(el("p", "editor-inline-note", "Нет подходящих значений"));
        more.hidden = true;
      }
      list.scrollTop = 0;
    };
    const find = searchBox("Найти значение", "", renderValues);
    renderValues("");
    footer.append(reset, button("Применить", () => apply({
      values: facets.every(([value]) => selected.has(value)) ? null : selected, min: "", max: "",
    }), { className: "editor-primary" }));
    facetsPanel.append(header, find, list, more, footer);
  }

  function updateFacetPanel() {
    for (const toggle of head.querySelectorAll("[data-filter-column]"))
      toggle.setAttribute("aria-expanded", String(toggle.dataset.filterColumn === filterColumn));
    const records = filterColumn ? getRecords() : [];
    renderFacets(records, selection(records));
  }

  function closeCellOnClickOutside(event) {
    if (event.button !== 0 || event.composedPath().includes(activeCell.cell)) return;
    finishCell();
    if (!replacePanel.hidden) previewReplacement();
  }

  function finishCell() {
    if (!activeCell) return;
    const { cell, id, focusOnClose } = activeCell;
    const row = cell.parentElement;
    activeCell = null;
    document.removeEventListener("pointerdown", closeCellOnClickOutside, true);
    if (changedOnly.checked && !isChanged(id)) {
      row.remove();
      renderedRows.delete(id);
      renderedView.rows = renderedView.rows.filter(record => record.id !== id);
      renderedView.start = -1;
      visibleCount = renderedView.rows.length;
      updateRowCount();
      if (focusOnClose) wrap.focus({ preventScroll: true });
      scheduleWindow();
    } else {
      const record = getRecord(id);
      const highlights = getHighlights(record, changedOnly.checked);
      for (const item of row.cells) {
        const key = item.dataset.column;
        item.classList.toggle("is-dirty", highlights?.has(key) || false);
        if (key !== "map") item.innerHTML = cellContent(record, columnsByKey.get(key));
      }
      cell.classList.remove("is-editing");
      renderedRows.get(id).record = record;
      const index = renderedView.rows.findIndex(item => item.id === id);
      if (index !== -1) renderedView.rows[index] = record;
      if (focusOnClose) cell.firstElementChild?.focus({ preventScroll: true });
    }
  }

  function startCell(cell, record, column, keys) {
    finishCell();
    const id = record.id;
    const before = getChanges(id);
    const originals = Object.fromEntries(keys.map(key => [key, before?.[key]]));
    activeCell = { cell, id };
    document.addEventListener("pointerdown", closeCellOnClickOutside, true);
    cell.classList.add("is-editing");
    const group = el("div", "editor-cell-fields");
    const inputs = keys.map(key => {
      const label = recordFieldLabel(key);
      const raw = recordFieldText(key, record[key]);
      const multiline = jsonRecordFields.includes(key) || key === "notes" || key === "source" || raw.length > 130;
      const input = key === "settlementId"
        ? selectInput(label, getSnapshot().settlements.map(item => [item.id, item.name]), raw)
        : textInput(label, raw, { tag: multiline ? "textarea" : "input", placeholder: "Введите значение" });
      if (numericRecordFields.includes(key)) input.inputMode = "decimal";
      input.setAttribute("autocomplete", "off");
      input.classList.toggle("is-dirty", Object.hasOwn(before || {}, key));
      input.oninput = () => {
        changeRecord(id, key, input.value);
        const pending = getChanges(id) || {};
        input.classList.toggle("is-dirty", Object.hasOwn(pending, key));
        cell.classList.toggle("is-dirty", getHighlights(getRecord(id), changedOnly.checked)?.has(column.key) || false);
      };
      group.append(keys.length > 1 ? field(label, input) : input);
      return input;
    });
    group.onfocusout = event => {
      if (activeCell?.cell !== cell || group.contains(event.relatedTarget)) return;
      finishCell();
      if (!replacePanel.hidden) previewReplacement();
    };
    group.onkeydown = event => {
      if (event.isComposing) return;
      const cancel = event.key === "Escape";
      const apply = event.key === "Enter" && (event.target.tagName === "INPUT" || event.ctrlKey || event.metaKey);
      if (!cancel && !apply) return;
      event.preventDefault();
      event.stopPropagation();
      if (cancel) for (const key of keys) changeRecord(id, key, originals[key]);
      if (activeCell) activeCell.focusOnClose = true;
      finishCell();
      if (!replacePanel.hidden) previewReplacement();
    };
    cell.replaceChildren(group);
    inputs[0].focus({ preventScroll: true });
    if (inputs[0].tagName === "INPUT") inputs[0].select();
  }

  function cellClasses(column, highlights) {
    const keys = fieldsByColumn.get(column.key);
    return [column.numeric && "table-number", keys.length && "is-editable",
      highlights?.has(column.key) && "is-dirty"].filter(Boolean).join(" ");
  }

  function cellContent(record, column) {
    const text = escapeHtml(cellText(record, column));
    if (!fieldsByColumn.get(column.key).length) return `<span class="editor-grid-text">${text}</span>`;
    return `<button type="button" class="editor-button editor-cell"
      aria-label="${escapeHtml(column.label)}, ${text}. Изменить"><span>${text}</span></button>`;
  }

  function draw(keepRowPosition = false) {
    clearTimeout(searchTimer);
    finishCell();
    const records = getRecords();
    const enabled = new Set([...getSnapshot().site.tableFilters, ...extraByKey.keys(), sourceRowColumn.key]);
    for (const key of filters.keys()) if (!enabled.has(key)) filters.delete(key);
    if (filterColumn && !enabled.has(filterColumn)) filterColumn = null;
    const state = selection(records);
    const rows = EstateTable.select(records, state);
    recordCount = records.length;
    if (!replacePanel.hidden) previewReplacement(records, rows);
    renderFacets(records, state);
    filterBar.replaceChildren();
    for (const key of filters.keys()) {
      filterBar.append(button(columnLabel(key), () => {
        filters.delete(key);
        draw();
      }, { icon: "close", className: "editor-filter-chip" }));
    }
    if (filters.size > 1) filterBar.append(button("Сбросить фильтры", () => {
      filters.clear(); filterColumn = null; draw();
    }, { className: "editor-quiet" }));
    filterBar.hidden = !filters.size;
    head.replaceChildren();
    const header = head.insertRow();
    for (const column of columns.filter(column => visibleColumns.has(column.key))) {
      const { key, label } = column;
      const th = el("th");
      th.dataset.column = key;
      th.scope = "col";
      const direction = sort?.key === key ? sort.direction : null;
      th.setAttribute("aria-sort", direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none");
      const group = el("div", "table-heading");
      const sortButton = button((key === "num" ? "№" : label) + (direction === "asc" ? " ↑" : direction === "desc" ? " ↓" : ""), () => {
        sort = { key, direction: direction === "asc" ? "desc" : "asc" };
        draw();
        head.querySelector(`[data-sort-column="${key}"]`)?.focus();
      });
      sortButton.dataset.sortColumn = key;
      sortButton.title = "Сортировать по столбцу «" + label + "»";
      group.append(sortButton);
      if (enabled.has(key)) {
        const toggle = button("Фильтр: " + label, () => {
          filterColumn = filterColumn === key ? null : key;
          updateFacetPanel();
          if (filterColumn) facetsPanel.querySelector("input")?.focus();
          else head.querySelector(`[data-filter-column="${key}"]`)?.focus();
        }, { icon: "filter", iconOnly: true, className: "table-filter-button" + (filters.has(key) ? " is-filtered" : "") });
        toggle.dataset.filterColumn = key;
        toggle.setAttribute("aria-expanded", String(filterColumn === key));
        group.append(toggle);
      }
      th.append(group);
      header.append(th);
    }
    const mapHeading = el("th", "", "Карта");
    mapHeading.scope = "col";
    header.append(mapHeading);
    renderRows(rows, keepRowPosition);
  }

  function emptyRows() {
    const message = recordCount ? "По этим условиям ничего не найдено." : "В таблице пока нет усадеб.";
    return `<tr><td colspan="${visibleColumns.size + 1}" class="table-empty">${message}</td></tr>`;
  }

  function updateRowCount() {
    range.textContent = visibleCount === recordCount ? `Усадеб: ${formatNumber(recordCount)}`
      : `Найдено: ${formatNumber(visibleCount)} из ${formatNumber(recordCount)}`;
  }

  function createRow(record) {
    const highlights = getHighlights(record, renderedView.includePublished);
    const cells = renderedView.shown.map(column => `<td data-column="${column.key}" class="${cellClasses(column, highlights)}">${cellContent(record, column)}</td>`).join("");
    const mapLabel = escapeHtml(`Усадьба № ${record.num} на карте`);
    rowTemplate.innerHTML = `<tr data-record-id="${Number(record.id)}">${cells}<td data-column="map" class="${highlights?.has("map") ? "is-dirty" : ""}">
      <button type="button" class="editor-button editor-icon-button editor-quiet editor-map-link"
        aria-label="${mapLabel}" title="${mapLabel}">${mapIcon}</button></td></tr>`;
    return rowTemplate.content.firstElementChild;
  }

  function spacerRow() {
    const row = el("tr", "editor-spacer-row");
    row.setAttribute("aria-hidden", "true");
    row.insertCell();
    return row;
  }

  function scheduleWindow() {
    if (rowFrame != null || !renderedView) return;
    rowFrame = requestAnimationFrame(() => {
      rowFrame = undefined;
      if (block.isConnected && wrap.clientHeight) renderWindow(wrap.scrollTop);
    });
  }

  function renderWindow(scrollTop) {
    const view = renderedView;
    let first = Math.min(Math.floor(scrollTop / rowHeight), Math.max(0, view.rows.length - 1));
    const pageSize = Math.ceil(Math.max(wrap.clientHeight, 360) / rowHeight);
    let start = Math.max(0, first - overscan);
    let end = Math.min(view.rows.length, first + pageSize + overscan);
    if (view.start === start && view.end === end) return;
    if (activeCell && !view.rows.slice(start, end).some(record => record.id === activeCell.id)) {
      finishCell();
      first = Math.min(first, Math.max(0, view.rows.length - 1));
      start = Math.max(0, first - overscan);
      end = Math.min(view.rows.length, first + pageSize + overscan);
    }
    view.start = start;
    view.end = end;
    table.setAttribute("aria-rowcount", String(view.rows.length + 1));
    if (!view.rows.length) {
      body.innerHTML = emptyRows();
      renderedRows.clear();
      return;
    }
    if (!topSpacer.isConnected) body.replaceChildren(topSpacer, bottomSpacer);
    const wanted = new Map(view.rows.slice(start, end).map(record => [record.id, record]));
    const focusedRow = table.getRootNode().activeElement?.closest("tr[data-record-id]");
    for (const [id, entry] of renderedRows) {
      if (wanted.get(id) === entry.record) continue;
      if (entry.element === focusedRow) wrap.focus({ preventScroll: true });
      entry.element.remove();
      renderedRows.delete(id);
    }
    let previous = topSpacer;
    for (let index = start; index < end; index++) {
      const record = view.rows[index];
      if (!renderedRows.has(record.id)) renderedRows.set(record.id, { record, element: createRow(record) });
      const row = renderedRows.get(record.id).element;
      row.setAttribute("aria-rowindex", String(index + 2));
      row.classList.toggle("editor-alternate-row", index % 2 === 1);
      if (row !== previous.nextElementSibling) previous.after(row);
      previous = row;
    }
    topSpacer.cells[0].style.height = (start * rowHeight) + "px";
    bottomSpacer.cells[0].style.height = ((view.rows.length - end) * rowHeight) + "px";
  }

  function moveBetweenWindows(event) {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
    const row = event.target.closest("tr[data-record-id]");
    if (!row) return;
    const direction = event.shiftKey ? -1 : 1;
    const edge = event.shiftKey ? renderedView.start : renderedView.end - 1;
    const index = Number(row.getAttribute("aria-rowindex")) - 2;
    if (index !== edge) return;
    const controls = row.querySelectorAll("button, input, textarea, select");
    const control = event.shiftKey ? controls[0] : controls[controls.length - 1];
    const next = renderedView.rows[index + direction];
    if (!next || event.target !== control) return;
    event.preventDefault();
    finishCell();
    const nextIndex = renderedView.rows.findIndex(record => record.id === next.id);
    wrap.scrollTop = nextIndex * rowHeight;
    renderWindow(wrap.scrollTop);
    const targets = renderedRows.get(next.id)?.element.querySelectorAll("button");
    (event.shiftKey ? targets?.[targets.length - 1] : targets?.[0])?.focus();
  }

  function renderRows(rows, keepRowPosition) {
    const previousTop = wrap.scrollTop, left = wrap.scrollLeft;
    const shown = columns.filter(column => visibleColumns.has(column.key));
    const includePublished = changedOnly.checked;
    const sameColumns = renderedView && renderedView.shown.length === shown.length &&
      renderedView.shown.every((column, index) => column === shown[index]);
    if (!sameColumns || renderedView.includePublished !== includePublished) {
      const widths = [...shown.map(column => columnWidths[column.key] ?? 132), columnWidths.map];
      colgroup.replaceChildren(...widths.map(width => {
        const col = el("col");
        col.style.width = width + "px";
        return col;
      }));
      table.style.minWidth = widths.reduce((sum, width) => sum + width, 0) + "px";
      topSpacer.cells[0].colSpan = bottomSpacer.cells[0].colSpan = widths.length;
      body.replaceChildren();
      renderedRows.clear();
    }
    const top = keepRowPosition
      ? Math.min(previousTop, Math.max(0, rows.length * rowHeight + head.offsetHeight - wrap.clientHeight)) : 0;
    renderedView = { rows, shown, includePublished };
    visibleCount = rows.length;
    updateRowCount();
    renderWindow(top);
    if (wrap.scrollTop !== top) wrap.scrollTop = top;
    if (wrap.scrollLeft !== left) wrap.scrollLeft = left;
  }

  return {
    block,
    finishCell,
    render() { updateToolbar(); draw(true); },
    reset() {
      finishCell();
      clearTimeout(searchTimer);
      query = city = "";
      find.value = "";
      sort = filterColumn = null;
      changedOnly.checked = false;
      filters.clear();
      visibleColumns = defaultColumns();
      picker.open = false;
      replacement.value = replaceResult.textContent = "";
      columnPicker.value = "";
      scopePicker.value = "all";
      whole.checked = true;
      matchCase.checked = false;
      mode.value = "search";
      updateSearchMode();
      wrap.scrollTo(0, 0);
    },
  };
}
