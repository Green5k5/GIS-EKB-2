const $ = (id) => document.getElementById(id);
const normalize = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .trim();
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const labels = {
  slug: "Обозначение",
  color: "Цвет",
  settlementId: "Поселение",
  name: "Название",
  num: "Номер",
  fileUrl: "Изображение",
  visible: "Показ на сайте",
  opacity: "Непрозрачность",
  rotation: "Поворот",
  crop: "Обрезка",
  bounds: "Размещение",
  sortOrder: "Порядок",
  geometry: "Контур",
  issues: "Замечания",
  sourceKey: "Ключ источника",
  term: "Термин",
  definition: "Определение",
  category: "Категория",
  description: "Описание",
  aliases: "Другие названия",
  filterKey: "Фильтр",
  filterValue: "Значения",
  filters: "Фильтры карты",
  tableFilters: "Фильтры таблицы",
  glossary: "Глоссарий",
  texts: "Тексты",
  areaFilter: "Фильтр площади",
  areaFilterTitle: "Название фильтра площади",
  icon: "Значок",
};
function description(row, kind, cities) {
  if (kind !== "records")
    return row.name || row.term || row.message || "Без названия";
  return [
    cities.get(row.settlementId),
    "№ " + row.num,
    row.surname,
    row.name,
    row.patronymic,
  ]
    .filter(Boolean)
    .join(" ");
}
function show(value, key) {
  if (value == null || value === "") return "—";
  if (key === "geometry") return value.type === "Point" ? "Точка" : "Контур";
  if (key === "opacity") return Math.round(value * 100) + "%";
  if (key === "rotation") return value + "°";
  if (key === "visible" || typeof value === "boolean")
    return value ? "Да" : "Нет";
  if (key === "crop" && Array.isArray(value))
    return value.map((v) => Math.round(v * 100) + "%").join(" / ");
  if (Array.isArray(value)) return value.map((v) => show(v)).join(" · ") || "—";
  if (typeof value === "object")
    return (
      value.message ||
      Object.entries(value)
        .map(([name, v]) => (labels[name] || name) + " — " + show(v, name))
        .join(" · ") ||
      "—"
    );
  return String(value);
}
export function compareVersions(
  before,
  after,
  columns,
  headerLabel = (name) => name,
) {
  function fieldTitle(kind, field) {
    if (kind === "records") {
      if (field === "name") return "Имя";
      if (field === "sourceKey") return "Порядковый номер строки в таблице";
      if (columns.has(field)) return columns.get(field);
    }
    return labels[field] || columns.get(field) || field;
  }
  const changes = [];
  const cities = new Map(
    [...(before.settlements || []), ...after.settlements].map((s) => [
      s.id,
      s.name,
    ]),
  );
  const rows = (state) => {
    const shapes = new Map((state.plots || []).map((p) => [p.id, p.geometry]));
    return (state.records || []).map((row) => ({
      ...row,
      geometry: shapes.get(row.plotId),
    }));
  };
  function compare(kind, caption, oldList, newList) {
    const index = (list) => new Map((list || []).map((r) => [r.id, r]));
    const a = index(oldList),
      b = index(newList);
    for (const id of new Set([...a.keys(), ...b.keys()])) {
      const old = a.get(id),
        next = b.get(id);
      const title = caption + " · " + description(next || old, kind, cities);
      const details = [];
      if (old && next) {
        for (const field of new Set([
          ...Object.keys(old),
          ...Object.keys(next),
        ])) {
          if (
            ["id", "localEdit", "plotId", "status", "crop_json"].includes(
              field,
            ) ||
            same(old[field], next[field])
          )
            continue;
          const name = fieldTitle(kind, field);
          if (field === "extra" || field === "sourceData") {
            const x = old[field] || {},
              y = next[field] || {};
            for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
              if (!same(x[k], y[k]))
                details.push([headerLabel(k), show(x[k]), show(y[k])]);
            }
          } else if (field === "geometry" && old[field] && next[field]) {
            details.push(["Контур", "Прежние границы", "Границы изменены"]);
          } else {
            const format = (v) =>
              field === "settlementId" ? cities.get(v) || v : show(v, field);
            details.push([name, format(old[field]), format(next[field])]);
          }
        }
        if (!details.length) continue;
      } else {
        const row = next || old;
        for (const field of Object.keys(row)) {
          if (
            ["id", "localEdit", "plotId", "status", "crop_json"].includes(field)
          )
            continue;
          if (
            field === "sourceKey" &&
            row.sourceData?.["Порядковый номер строки в таблице"] != null
          )
            continue;
          if (field === "extra" || field === "sourceData") {
            for (const [k, v] of Object.entries(row[field] || {})) {
              if (
                field === "sourceData" &&
                (details.some((d) => d[0] === headerLabel(k)) ||
                  Object.keys(row).some(
                    (key) =>
                      fieldTitle(kind, key) === headerLabel(k) &&
                      row[key] != null &&
                      row[key] !== "",
                  ))
              )
                continue;
              details.push([
                headerLabel(k),
                old ? show(v) : "—",
                next ? show(v) : "—",
              ]);
            }
          } else if (row[field] != null && row[field] !== "") {
            const value =
              field === "settlementId"
                ? cities.get(row[field]) || row[field]
                : show(row[field], field);
            details.push([
              fieldTitle(kind, field),
              old ? value : "—",
              next ? value : "—",
            ]);
          }
        }
      }
      changes.push({
        kind,
        id,
        title,
        details,
        type: !old ? "Добавлено" : !next ? "Убрано" : "Изменено",
      });
    }
  }
  compare(
    "features",
    "Объект карты",
    before.historicalFeatures,
    after.historicalFeatures,
  );
  compare("warnings", "Замечание", before.warnings, after.warnings);
  compare("plans", "План", before.overlays, after.overlays);
  compare("towns", "Поселение", before.settlements, after.settlements);
  compare("records", "Усадьба", rows(before), rows(after));
  compare("glossary", "Термин", before.glossary, after.glossary);
  if (!same({ ...before.settings }, { ...after.settings }))
    changes.push({
      kind: "site",
      title: "Настройки сайта",
      type: "Изменено",
      details: [["Настройки", show(before.settings), show(after.settings)]],
    });
  const old = before.content || {},
    next = after.content || {};
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (!same(old[key], next[key]))
      changes.push({
        kind: "site",
        title: labels[key] || key,
        type: !(key in next)
          ? "Убрано"
          : !(key in old)
            ? "Добавлено"
            : "Изменено",
        details: [["Настройки", show(old[key]), show(next[key])]],
      });
  }
  return changes;
}

export function createTools({
  api,
  esc,
  action,
  confirmAction,
  toast,
  refresh,
  reviewData,
  canNavigate,
  createImportTable,
  createMap,
  feature,
  planImageUrl,
  adminTheme,
  publishReviewed,
}) {
  let archived = [],
    limit = 50,
    changes = [],
    count = 40,
    request = 0,
    archiveRequest = 0;
  function renderArchive() {
    const query = normalize($("archiveSearch").value),
      kind = $("archiveFilter").value;
    const rows = archived.filter(
      (r) =>
        (!kind || r.kind === kind) &&
        normalize(r.title + " " + r.subtitle).includes(query),
    );
    $("archiveSummary").textContent = "Найдено: " + rows.length;
    $("archiveRows").innerHTML =
      rows
        .slice(0, limit)
        .map(
          (r) =>
            '<article class="release-card"><div><h3>' +
            esc(r.title) +
            "</h3><p>" +
            esc(r.subtitle) +
            '</p></div><button class="secondary" data-back="' +
            r.kind +
            "/" +
            r.id +
            '">Восстановить</button></article>',
        )
        .join("") ||
      '<div class="empty-list">' +
        (archived.length ? "Нет совпадений" : "Архив пуст") +
        "</div>";
    $("archiveMore").hidden = rows.length <= limit;
  }
  async function archive() {
    const seq = ++archiveRequest;
    archived = [];
    $("archiveRows").replaceChildren();
    $("archiveMore").hidden = true;
    $("archiveSummary").textContent = "Загружаем архив…";
    try {
      const data = await api("/archive");
      if (seq !== archiveRequest) return;
      archived = ["records", "plans"].flatMap((kind) =>
        data[kind].map((r) => ({
          ...r,
          kind,
          title:
            kind === "records"
              ? [r.city, "№ " + r.num, r.surname, r.name, r.patronymic]
                  .filter(Boolean)
                  .join(" ")
              : "План · " + r.name,
          subtitle: [
            r.street,
            new Date(r.archivedAt.replace(" ", "T") + "Z").toLocaleString(
              "ru-RU",
            ),
          ]
            .filter(Boolean)
            .join(" · "),
        })),
      );
      archived.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
      limit = 50;
      renderArchive();
    } catch (error) {
      $("archiveSummary").textContent = error.message;
    }
  }
  $("archiveSearch").oninput = $("archiveFilter").onchange = () => {
    limit = 50;
    renderArchive();
  };
  $("archiveMore").onclick = () => {
    limit += 50;
    renderArchive();
  };
  $("archiveRows").onclick = action(async (e) => {
    const button = e.target.closest("[data-back]");
    if (!button) return;
    const row = archived.find(
      (item) => item.kind + "/" + item.id === button.dataset.back,
    );
    if (
      !row ||
      !(await confirmAction(
        "Вернуть в рабочую версию?",
        row.title,
        "Восстановить",
      ))
    )
      return;
    await api("/archive/" + button.dataset.back, { method: "POST" });
    await refresh();
    toast("Объект восстановлен в черновике.");
  });
  const dialog = $("versionDiff");
  const visuals = createComparison({
    createImportTable,
    createMap,
    feature,
    planImageUrl,
    adminTheme,
    esc,
  });
  const from = $("diffFrom"), to = $("diffTo");
  const snapshots = new Map();
  let workspace, reviewedRevision;
  const versionName = key => key === "draft" ? "Черновик" : key ? "Версия №" + key : "До первой публикации";
  $("diffPublish").onclick = async () => {
    $("diffPublish").disabled = true;
    try {
      if (await publishReviewed(reviewedRevision)) dialog.close();
    } catch (error) {
      $("diffPublish").hidden = true;
      $("diffSummary").textContent = error.message;
      $("diffPublish").hidden = true;
    } finally {
      $("diffPublish").disabled = false;
    }
  };
  function renderChanges() {
    const q = normalize($("diffQuery").value),
      type = $("diffType").value;
    const filtered = changes.filter(
      (c) =>
        (!type || type === c.type) &&
        (!q ||
          normalize(c.title + " " + c.details.flat().join(" ")).includes(q)),
    );
    $("diffRows").innerHTML =
      filtered
        .slice(0, count)
        .map(
          (c) =>
            '<details><summary><span class="diff-tag" data-type="' +
            c.type +
            '">' +
            c.type +
            "</span> " +
            esc(c.title) +
            '</summary><div class="diff-values">' +
            c.details
              .map(
                ([name, old, next]) =>
                  '<div class="diff-field"><b>' +
                  esc(name) +
                  "</b><del>" +
                  esc(old) +
                  "</del><ins>" +
                  esc(next) +
                  "</ins></div>",
              )
              .join("") +
            "</div></details>",
        )
        .join("") ||
      '<p class="empty-list">' +
        (changes.length
          ? "Нет совпадений"
          : "Различий в проверенных данных нет") +
        "</p>";
    $("diffMore").hidden = filtered.length <= count;
  }
  $("diffQuery").oninput = $("diffType").onchange = () => {
    count = 40;
    renderChanges();
  };
  $("diffMore").onclick = () => {
    count += 40;
    renderChanges();
  };
  $("diffClose").onclick = () => dialog.close();
  dialog.onclose = () => {
    request++;
    workspace = reviewedRevision = null;
    snapshots.clear();
    changes = [];
    $("diffRows").replaceChildren();
    visuals.clear();
  };
  $("diffEdit").onclick = () => {
    dialog.close();
    reviewData();
  };
  function resetComparison() {
    reviewedRevision = null;
    changes = [];
    count = 40;
    $("diffQuery").value = $("diffType").value = "";
    $("diffTitle").textContent = "Сравнение версий";
    $("diffSummary").textContent = "Сверяем усадьбы, планы, глоссарий и настройки…";
    $("diffMore").hidden = $("diffEdit").hidden = true;
    $("diffBody").hidden = $("diffPublish").hidden = true;
    visuals.clear();
    dialog.scrollTop = 0;
  }

  async function compare(id, history = false) {
    const seq = ++request;
    resetComparison();
    $("diffVersions").hidden = true;
    dialog.showModal();
    try {
      const current = await api("");
      if (seq !== request) return;
      workspace = current;
      const [latest, previous] = current.releases;
      const pair = history && previous;
      for (const select of [from, to]) {
        select.replaceChildren(new Option("Черновик · сохранённые правки", "draft"));
        for (const release of current.releases) {
          const date = new Date(release.createdAt.replace(" ", "T") + "Z")
            .toLocaleString("ru-RU", {dateStyle:"short", timeStyle:"short"});
          const status = release === latest ? " · На сайте" : "";
          const note = release.note ? " · " + release.note : "";
          select.add(new Option(versionName(release.id) + status + " · " + date + note, release.id));
        }
      }
      from.value = String(pair ? previous.id : id ?? latest?.id ?? "");
      to.value = pair ? String(latest.id) : "draft";
      $("diffVersions").hidden = !latest;
      await showPair();
    } catch (error) {
      if (seq === request) $("diffSummary").textContent = error.message;
    }
  }

  function snapshot(key) {
    if (key === "draft") return workspace;
    if (!key) return {};
    if (!snapshots.has(key)) {
      const pending = api("/versions/" + key);
      snapshots.set(key, pending);
      pending.catch(() => {
        if (snapshots.get(key) === pending) snapshots.delete(key);
      });
    }
    return snapshots.get(key);
  }

  async function showPair() {
    const seq = ++request;
    resetComparison();
    const left = from.value, right = to.value;
    for (const key of snapshots.keys())
      if (key !== left && key !== right) snapshots.delete(key);
    for (const select of [from, to]) {
      select.title = select.selectedOptions[0]?.text || "";
      select.dataset.previous = select.value;
    }
    const review = right === "draft" && left === String(workspace.releases[0]?.id ?? "");
    const savedOnly = (left === "draft" || right === "draft") && !canNavigate();
    if (review) $("diffTitle").textContent = "Изменения для публикации";
    try {
      const [before, after] = await Promise.all([snapshot(left), snapshot(right)]);
      if (seq !== request) return;
      changes = compareVersions(before, after, EstateTable.labels, EstateTable.headerLabel);
      $("diffSummary").textContent =
        (savedOnly ? "Несохранённые правки не включены. " : "") +
        ["Добавлено", "Изменено", "Убрано"]
          .map(type => type + ": " + changes.filter(c => c.type === type).length)
          .join("   ·   ");
      renderChanges();
      $("diffBody").hidden = false;
      $("beforeLabel").textContent = "До · " + versionName(left);
      $("afterLabel").textContent = "После · " + versionName(right);
      visuals.load(before, { ...after, site: after.site ?? workspace.site }, changes);
      if (review && !savedOnly && changes.length) {
        reviewedRevision = workspace.revision;
        $("diffPublish").hidden = false;
        $("diffEdit").hidden = !changes.some(c => c.kind === "records");
      }
    } catch (error) {
      if (seq !== request) return;
      $("diffBody").hidden = true;
      $("diffSummary").textContent = error.message;
    }
  }
  for (const [select, other] of [[from, to], [to, from]]) {
    select.onchange = () => {
      if (select.value === other.value) other.value = select.dataset.previous;
      showPair();
    };
  }
  $("diffSwap").onclick = () => {
    [from.value, to.value] = [to.value, from.value];
    showPair();
  };
  $("compareVersions").onclick = () => compare(undefined, true);
  $("publishState").onclick =
    $("reviewDraft").onclick =
    $("compareLatest").onclick =
      () => compare();
  $("editLatest").onclick = reviewData;
  return { archive, compare };
}
export function shiftBounds(bounds, dx, dy, size) {
  return bounds.map(([lat, lng]) => {
    const p = Kartograf.project(lat, lng);
    const next = Kartograf.unproject(p.x + dx / size, p.y + dy / size);
    return [next.lat, next.lng];
  });
}
export function planControls({
  map,
  draft,
  preview,
  getLayer,
  mark,
  stopTool,
  imageDownloadUrl,
}) {
  const form = $("overlayForm"),
    initial = structuredClone(draft);
  const handle = document.createElement("button");
  handle.type = "button";
  handle.id = "planGrip";
  handle.title =
    "Перетащите план или сдвигайте стрелками. Shift — шаг 10 пикселей";
  handle.setAttribute("aria-label", handle.title);
  handle.textContent = "✥";
  map.container.append(handle);
  const bar = document.createElement("div");
  bar.className = "plan-toolbar";
  bar.innerHTML =
    '<button id="planUndo" type="button" class="secondary">↶ Назад</button><button id="planRedo" type="button" class="secondary">↷ Вперёд</button><button id="planReset" type="button" class="text-button">Сбросить</button><button type="button" id="planFit" class="secondary">Весь план</button><button type="button" id="planPeek" class="secondary" aria-pressed="false">Скрыть для сверки</button>';
  form.querySelector(".layer-preview-note").textContent =
    "Перетащите метку в центре плана. Стрелки сдвигают её на пиксель, с Shift — на десять.";
  form.querySelector(".layer-preview-note").after(bar);
  const past = [],
    future = [];
  let drag = null,
    hidden = false,
    activeInput = null;
  const update = () => {
    $("planUndo").disabled = !past.length;
    $("planRedo").disabled = !future.length;
    $("planReset").disabled = same(draft, initial);
    mark(!initial.id || !same(draft, initial));
  };
  function remember() {
    if (!same(past.at(-1), draft)) past.push(structuredClone(draft));
    if (past.length > 60) past.shift();
    future.length = 0;
    activeInput = null;
  }
  function position() {
    const a = map.latLngToContainerPoint(draft.bounds[0]),
      b = map.latLngToContainerPoint(draft.bounds[1]);
    handle.style.left = (a.x + b.x) / 2 + "px";
    handle.style.top = (a.y + b.y) / 2 + "px";
    handle.hidden = hidden;
    if (getLayer() && getLayer().visible === hidden)
      getLayer().setVisible(!hidden);
    update();
  }
  function restore(value) {
    stopTool();
    activeInput = null;
    Object.assign(draft, structuredClone(value));
    const input = (name) => form.elements.namedItem(name);
    input("name").value = draft.name;
    input("visible").checked = draft.visible;
    input("rotation").value = draft.rotation || 0;
    input("opacity").value = draft.opacity * 100;
    $("rotationValue").textContent = (draft.rotation || 0) + "°";
    $("opacityValue").textContent = Math.round(draft.opacity * 100) + "%";
    for (let i = 0; i < 4; i++) {
      const n = Math.round((draft.crop?.[i] || 0) * 100);
      input("crop" + i).value = n;
      $("cropValue" + i).textContent = n + "%";
    }
    $("downloadOverlayImage").href = imageDownloadUrl(draft);
    preview();
  }
  $("planUndo").onclick = () => {
    if (past.length) {
      future.push(structuredClone(draft));
      restore(past.pop());
    }
  };
  $("planRedo").onclick = () => {
    if (future.length) {
      past.push(structuredClone(draft));
      restore(future.pop());
    }
  };
  $("planReset").onclick = () => {
    remember();
    restore(initial);
  };
  $("planFit").onclick = () =>
    map.fitBounds(draft.bounds, {
      padding: [60, 60],
      maxZoom: 19,
      animate: true,
    });
  $("planPeek").onclick = (e) => {
    hidden = !hidden;
    e.currentTarget.setAttribute("aria-pressed", String(hidden));
    e.currentTarget.textContent = hidden
      ? "Показать план"
      : "Скрыть для сверки";
    position();
  };
  form.addEventListener(
    "input",
    (e) => {
      if (activeInput !== e.target) remember();
      activeInput = e.target;
    },
    true,
  );
  form.addEventListener("change", () => {
    activeInput = null;
  });
  handle.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    map.stop();
    stopTool();
    handle.setPointerCapture(e.pointerId);
    drag = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      bounds: draft.bounds,
      size: map.worldSize,
    };
  };
  handle.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved) {
      remember();
      drag.moved = true;
    }
    draft.bounds = shiftBounds(
      drag.bounds,
      e.clientX - drag.x,
      e.clientY - drag.y,
      drag.size,
    );
    preview();
  };
  handle.onlostpointercapture = () => {
    drag = null;
  };
  handle.onkeydown = (e) => {
    const d = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) remember();
    const step = e.shiftKey ? 10 : 1;
    draft.bounds = shiftBounds(
      draft.bounds,
      d[0] * step,
      d[1] * step,
      map.worldSize,
    );
    preview();
  };
  const shortcut = (e) => {
    if (
      !(e.ctrlKey || e.metaKey) ||
      e.code !== "KeyZ" ||
      e.target.matches("input,textarea") ||
      document.querySelector("dialog[open]")
    )
      return;
    e.preventDefault();
    $(e.shiftKey ? "planRedo" : "planUndo").click();
  };
  document.addEventListener("keydown", shortcut);
  map.on("move resize", position);
  update();
  return {
    remember,
    position,
    dispose() {
      document.removeEventListener("keydown", shortcut);
      map.off("move resize", position);
      handle.remove();
    },
  };
}

export function bindQuickMenu({
  map,
  estates,
  openRecord,
  getData,
  enabled,
  addAt,
  archive,
  toast,
  similar,
}) {
  const menu = $("quickActions");
  const close = () => {
    menu.hidden = true;
  };
  const action = (title, fn) => {
    const b = document.createElement("button");
    b.textContent = title;
    b.onclick = async () => {
      close();
      try {
        await fn();
      } catch (err) {
        toast(err.message, true);
      }
    };
    menu.append(b);
  };
  function open(event, record, point) {
    if (!enabled() || !getData() || (!record && !point)) return;
    event.preventDefault();
    menu.replaceChildren();
    if (record) {
      const label = document.createElement("strong");
      label.textContent = ["№ " + record.num, record.surname, record.name]
        .filter(Boolean)
        .join(" ");
      menu.append(label);
      action("Открыть карточку", () => openRecord(record.id));
      action("Создать похожую усадьбу", () => similar(record));
      action("Скопировать сведения", async () => {
        await navigator.clipboard.writeText(
          [label.textContent, record.patronymic, record.street, record.source]
            .filter(Boolean)
            .join(" · "),
        );
        toast("Сведения скопированы.");
      });
      action("Переместить в архив", () => archive(record));
    }
    if (point) {
      action("Добавить усадьбу здесь", () => addAt(point));
      action("Скопировать координаты", async () => {
        await navigator.clipboard.writeText(
          point.lat.toFixed(7) + ", " + point.lng.toFixed(7),
        );
        toast("Координаты скопированы.");
      });
    }
    menu.hidden = false;
    menu.style.left =
      Math.max(6, Math.min(event.clientX, innerWidth - menu.offsetWidth - 8)) +
      "px";
    menu.style.top =
      Math.max(
        6,
        Math.min(event.clientY, innerHeight - menu.offsetHeight - 8),
      ) + "px";
    menu.querySelector("button")?.focus({ preventScroll: true });
  }
  $("recordList").oncontextmenu = (e) => {
    const row = e.target.closest("[data-record]");
    if (row)
      open(
        e,
        getData().records.find((r) => r.id === Number(row.dataset.record)),
      );
  };
  map.canvas.addEventListener("contextmenu", (e) => {
    if (!enabled() || !getData()) return;
    const rect = map.canvas.getBoundingClientRect(),
      x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    const record = estates.hitTest(x, y, 5, map._view())?.data;
    open(e, record, map.containerPointToLatLng({ x, y }));
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.contains(e.target)) close();
    },
    true,
  );
  menu.onfocusout = (e) => {
    if (!menu.contains(e.relatedTarget)) close();
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  document.addEventListener(
    "scroll",
    (e) => {
      if (e.target !== menu) close();
    },
    true,
  );
  window.addEventListener("resize", close);
}

// Map and table comparisons share the same two immutable workspace snapshots.
export function comparisonRows(before, after, changes) {
  function index(state) {
    const shapes = new Map((state.plots || []).map((p) => [p.id, p.geometry]));
    return new Map(
      (state.records || []).map((r) => [
        r.id,
        { ...r, geometry: shapes.get(r.plotId) },
      ]),
    );
  }
  const old = index(before),
    next = index(after);
  const records = [],
    plots = [],
    plans = [];
  for (const entry of changes) {
    if (entry.kind === "plans") {
      plans.push({
        ...entry,
        pair: [before, after].map((s) =>
          s.overlays?.find((p) => p.id === entry.id),
        ),
      });
      continue;
    }
    if (entry.kind !== "records") continue;
    const id = entry.id,
      a = old.get(id),
      b = next.get(id);
    const fields = {};
    if (a && b)
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (key !== "localEdit" && !same(a[key], b[key]))
          fields[key] = b[key] ?? null;
      }
    records.push(
      !a
        ? { action: "create", changes: b }
        : !b
          ? { action: "archive", id }
          : { id, changes: fields },
    );
    const location = (r) =>
      r?.geometry ||
      (Number.isFinite(r?.lat) && Number.isFinite(r?.lng)
        ? [r.lat, r.lng]
        : null);
    if (!same(location(a), location(b))) plots.push({ ...entry, pair: [a, b] });
  }
  return { records, plots, plans };
}

function createComparison({
  createImportTable,
  createMap,
  feature,
  planImageUrl,
  adminTheme,
  esc,
}) {
  const tabs = [...$("diffTabs").querySelectorAll("button")];
  const picker = $("diffObject");
  const choice = $("diffChoice"),
    menu = $("diffMenu"),
    options = $("diffOptions"),
    find = $("diffFind");
  function hidePicker(focus = false) {
    menu.hidden = true;
    choice.setAttribute("aria-expanded", "false");
    if (focus) choice.focus({ preventScroll: true });
  }
  function showOptions() {
    const query = normalize(find.value);
    const matches = Array.from(picker.options).filter((o) =>
      normalize(o.text).includes(query),
    );
    options.replaceChildren(
      ...matches.map((o) => {
        const row = document.createElement("button");
        row.type = "button";
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(o.selected));
        row.textContent = o.text;
        row.tabIndex = -1;
        row.onclick = () => {
          picker.selectedIndex = o.index;
          hidePicker(true);
          paint();
        };
        return row;
      }),
    );
    if (!matches.length) options.textContent = "Нет совпадений";
    options.scrollTop = 0;
  }
  choice.onclick = () => {
    if (!menu.hidden) return hidePicker();
    find.value = "";
    find.hidden = picker.length < 8;
    showOptions();
    menu.hidden = false;
    choice.setAttribute("aria-expanded", "true");
    const selected = options.querySelector('[aria-selected="true"]');
    (find.hidden ? selected : find)?.focus({ preventScroll: true });
    if (selected)
      options.scrollTop = selected.offsetTop - options.clientHeight / 2;
  };
  find.oninput = showOptions;
  $("diffPicker").onkeydown = (event) => {
    if (menu.hidden) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        choice.click();
      }
      return;
    }
    const current = event.target.closest('[role="option"]');
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hidePicker(true);
      return;
    }
    if (event.key === "Enter" && event.target === find) {
      event.preventDefault();
      options.firstElementChild?.click();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "ArrowDown"
        ? current?.nextElementSibling || options.firstElementChild
        : current?.previousElementSibling ||
          (find.hidden ? options.lastElementChild : find);
    next?.focus();
  };
  $("diffPicker").onfocusout = (e) => {
    if (e.relatedTarget && !$("diffPicker").contains(e.relatedTarget))
      hidePicker();
  };
  $("versionDiff").addEventListener("pointerdown", (e) => {
    if (!$("diffPicker").contains(e.target)) hidePicker();
  });
  let grid, maps, states, groups, section, fitArea;
  const layers = [[], []];
  const values = (item) =>
    item?.geometry
      ? (item.geometry.type === "MultiPolygon"
          ? item.geometry.coordinates.flat()
          : item.geometry.coordinates
        ).flatMap((ring) =>
          ring
            .filter((p, i) => !i || i !== ring.length - 1 || !same(p, ring[0]))
            .map(([x, y]) => [y, x]),
        )
      : Number.isFinite(item?.lat) && Number.isFinite(item?.lng)
        ? [[item.lat, item.lng]]
        : [];
  function clearLayers() {
    maps?.forEach((m, i) => {
      m.stop();
      for (const layer of layers[i]) m.removeLayer(layer);
      layers[i] = [];
    });
  }
  function ensureMaps() {
    if (!maps) {
      maps = ["beforeMap", "afterMap"].map((id) => createMap(id));
      maps.forEach((m, i) =>
        m.on("move", () => {
          if ($("diffMaps").hidden || !$("versionDiff").open) return;
          const other = maps[1 - i],
            a = m.getCenter(),
            b = other.getCenter();
          if (
            Math.abs(m.getZoom() - other.getZoom()) > 1e-8 ||
            Math.abs(a.lat - b.lat) + Math.abs(a.lng - b.lng) > 1e-8
          )
            other.setView(a, m.getZoom());
        }),
      );
    }
    maps.forEach((m) => {
      m.setTheme(adminTheme());
      m.invalidateSize();
    });
  }
  function fit() {
    if (!fitArea?.isValid()) return;
    maps.forEach((m) =>
      m.fitBounds(fitArea, { animate: false, padding: [42, 42], maxZoom: 20 }),
    );
  }
  function planCorners(o) {
    if (!o?.bounds) return [];
    const b = new Kartograf.LatLngBounds(o.bounds);
    const nw = Kartograf.project(b.north, b.west),
      se = Kartograf.project(b.south, b.east);
    const angle = ((o.rotation || 0) * Math.PI) / 180,
      c = Math.cos(angle),
      s = Math.sin(angle);
    const [l, t, r, d] = o.crop || [0, 0, 0, 0];
    return [
      [l, t],
      [1 - r, t],
      [1 - r, 1 - d],
      [l, 1 - d],
    ].map(([u, v]) => {
      const x = (u - 0.5) * (se.x - nw.x),
        y = (v - 0.5) * (se.y - nw.y);
      const p = Kartograf.unproject(
        (nw.x + se.x) / 2 + x * c - y * s,
        (nw.y + se.y) / 2 + x * s + y * c,
      );
      return [p.lat, p.lng];
    });
  }
  function paint(reset = true) {
    const index = picker.selectedIndex,
      item = groups[section][index];
    if (!item) return;
    const plan = section === "plans";
    choice.textContent = picker.options[index].text;
    choice.title = choice.textContent;
    $("diffPrev").disabled = index <= 0;
    $("diffNext").disabled = index >= picker.length - 1;
    $("diffVertices").parentElement.hidden = plan;
    $("diffOpacity").parentElement.hidden = !plan;
    clearLayers();
    ensureMaps();
    fitArea = new Kartograf.LatLngBounds();
    const points = item.pair.map((obj) =>
      plan ? planCorners(obj) : values(obj),
    );
    points.forEach((list) => list.forEach((p) => fitArea.extend(p)));
    const coord = (p) =>
      p ? p.map((n) => Number(n).toFixed(7)).join(", ") : "—";
    maps.forEach((m, i) => {
      const state = states[i],
        target = item.pair[i],
        color = i ? "#148461" : "#d35c34";
      const add = (layer) => {
        layers[i].push(layer);
        m.addLayer(layer);
      };
      const label = $(i ? "afterCaption" : "beforeCaption");
      label.textContent = !target
        ? "Объекта нет в этой версии"
        : plan
          ? (target.visible ? "На карте" : "Скрыт на сайте") +
            " · Непрозрачность " +
            Math.round(
              ($("diffOpacity").checked ? 0.45 : target.opacity) * 100,
            ) +
            "% · Поворот " +
            (target.rotation || 0) +
            "°"
          : points[i].length > 1
            ? "Вершин: " + points[i].length
            : points[i].length
              ? coord(points[i][0])
              : "Нет координат";
      if (plan && target?.visible) {
        const overlay = new Kartograf.ImageOverlay(
          planImageUrl(target.fileUrl),
          target.bounds,
          {
            ...target,
            opacity: $("diffOpacity").checked ? 0.45 : target.opacity,
            zIndex: 100,
          },
        );
        add(overlay);
        const check = () => {
          if (!layers[i].includes(overlay)) return;
          if (overlay.state === "error")
            label.textContent = "Не удалось загрузить изображение плана";
          else if (overlay.state === "loading") setTimeout(check, 300);
        };
        setTimeout(check, 350);
      }
      const source = { fortress: [], rivers: [], streets: [] };
      for (const f of state.historicalFeatures || [])
        if (f.visible && source[f.type])
          source[f.type].push({ name: f.name, lines: f.geometry.coordinates });
      const history = window.createHistoricalLayer(source);
      history.setTheme(adminTheme() === "dark");
      history.setPlanMode(plan);
      add(history);
      const context = new Kartograf.FeatureLayer({ zIndex: 300 });
      context.setFeatures(
        state.surroundings.filter((f) => plan || f.id !== item.id),
      );
      add(context);
      if (!plan && points[i].length) {
        const focus = new Kartograf.FeatureLayer({ zIndex: 400 });
        const shapes = [
          {
            ...feature(target, target.geometry),
            color,
            weight: 3,
            fillOpacity: 0.28,
            radius: 8,
          },
        ];
        if ($("diffVertices").checked && target.geometry)
          points[i].forEach((center, j) =>
            shapes.push({
              id: -j - 1,
              center,
              color,
              radius: 4,
              fillOpacity: 1,
              weight: 1,
              opacity: 1,
            }),
          );
        focus.setFeatures(shapes);
        add(focus);
      }
    });
    if (reset) fit();
    const rows = Array.from(
      { length: Math.max(...points.map((p) => p.length)) },
      (_, j) => {
        const a = points[0][j],
          b = points[1][j];
        const distance =
          a && b
            ? Math.hypot(
                (a[0] - b[0]) * 111320,
                (a[1] - b[1]) *
                  111320 *
                  Math.cos(((a[0] + b[0]) * Math.PI) / 360),
              )
            : null;
        return (
          "<tr><th>" +
          (j + 1) +
          "</th><td>" +
          coord(a) +
          "</td><td>" +
          coord(b) +
          "</td><td>" +
          (distance == null ? "—" : distance.toFixed(2) + " м") +
          "</td></tr>"
        );
      },
    );
    $("diffMetrics").innerHTML =
      "<details><summary>" +
      (plan ? "Углы плана" : "Координаты") +
      " · широта, долгота</summary>" +
      "<table><thead><tr><th>№</th><th>До</th><th>После</th><th>Сдвиг по порядку точек, ≈</th></tr></thead><tbody>" +
      rows.join("") +
      "</tbody></table></details>";
  }
  picker.onchange = () => paint();
  $("diffOpacity").onchange = $("diffVertices").onchange = () => paint(false);
  $("diffFit").onclick = fit;
  $("diffPrev").onclick = () => {
    picker.selectedIndex--;
    paint();
  };
  $("diffNext").onclick = () => {
    picker.selectedIndex++;
    paint();
  };
  function select(key, index = 0) {
    hidePicker();
    section = key;
    for (const tab of tabs)
      tab.setAttribute("aria-pressed", String(tab.dataset.section === key));
    $("diffGrid").hidden = key !== "records";
    $("diffDetails").hidden = key !== "all";
    $("diffMaps").hidden = key !== "plans" && key !== "plots";
    if ($("diffMaps").hidden) clearLayers();
    if (!$("diffMaps").hidden) {
      picker.replaceChildren(
        ...groups[key].map(
          (c, j) =>
            new Option(
              j +
                1 +
                " / " +
                groups[key].length +
                " · " +
                c.type +
                " · " +
                c.title,
              j,
            ),
        ),
      );
      picker.selectedIndex = index;
      paint();
    }
  }
  for (const tab of tabs) tab.onclick = () => select(tab.dataset.section);
  return {
    load(before, after, changes) {
      groups = { ...comparisonRows(before, after, changes), all: changes };
      states = [before, after].map((state) => {
        const shapes = new Map(
          (state.plots || []).map((p) => [p.id, p.geometry]),
        );
        const surroundings = [];
        for (const row of state.records || []) {
          const g = shapes.get(row.plotId);
          if (g || (Number.isFinite(row.lat) && Number.isFinite(row.lng)))
            surroundings.push({
              ...feature(row, g),
              cacheGeometry: true,
              color: "#C49A5C",
              weight: 1.5,
              fillOpacity: g ? 0.35 : 0.18,
              opacity: g ? 0.8 : 0.95,
              dashed: !g,
            });
        }
        return { ...state, surroundings };
      });
      for (const tab of tabs) {
        const n = groups[tab.dataset.section].length;
        tab.disabled = !n && tab.dataset.section !== "all";
        tab.dataset.title ??= tab.textContent;
        tab.textContent = tab.dataset.title + " · " + n;
      }
      select(
        groups.plans.length
          ? "plans"
          : groups.plots.length
            ? "plots"
            : groups.records.length
              ? "records"
              : "all",
      );
      if (groups.records.length) {
        grid ??= createImportTable($("diffGrid"), (id) => {
          select(
            "plots",
            groups.plots.findIndex((p) => p.id === id),
          );
        });
        grid.styled.catch((e) => ($("diffSummary").textContent = e.message));
        const settlements = [
          ...new Map(
            [...(before.settlements || []), ...after.settlements].map((s) => [
              s.id,
              s,
            ]),
          ).values(),
        ];
        const ids = new Set(groups.plots.map((p) => p.id));
        grid.show(
          { ...after, settlements, records: before.records || [] },
          groups.records.map((edit) => ({
            ...edit,
            mapId: ids.has(edit.id ?? edit.changes?.id)
              ? (edit.id ?? edit.changes.id)
              : null,
          })),
        );
      }
    },
    clear() {
      clearLayers();
      hidePicker();
      options.replaceChildren();
      states = groups = fitArea = null;
      picker.replaceChildren();
    },
  };
}
