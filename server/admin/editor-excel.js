export function patches(changes, records) {
  const byId = new Map(records.map((r) => [r.id, r])),
    edits = new Map();
  for (const {
    id,
    group,
    prop,
    value,
    selected,
    sourceValue,
    label,
  } of changes) {
    if (!selected) continue;
    if (!edits.has(id)) edits.set(id, { id, changes: {} });
    const patch = edits.get(id).changes;
    if (sourceValue != null)
      (patch.sourceData ??= { ...byId.get(id).sourceData })[label] =
        sourceValue;
    if (group) (patch[group] ??= { ...byId.get(id)[group] })[prop] = value;
    else patch[prop] = value;
  }
  return [...edits.values()];
}
export function planExcel(result, records, mode) {
  const rows = [];
  if (mode !== "delete") {
    for (const changes of result.additions)
      rows.push({ action: "create", changes });
    const changes = result.changes.filter(
      (c) => mode === "replace" || String(c.old ?? "").trim() === "",
    );
    rows.push(
      ...patches(
        changes.map((c) => ({ ...c, selected: true })),
        records,
      ),
    );
  }
  if (mode !== "add") {
    for (const id of result.removals) rows.push({ action: "archive", id });
  }
  return rows;
}

export function initExcelReview({
  api,
  refresh,
  confirmAction,
  toast,
  latestRelease,
  createImportTable,
  prepareBundle,
}) {
  const ui = (name) => document.getElementById("excel" + name);
  const panel = ui("Review"),
    status = ui("Status"),
    sheet = ui("Sheet"),
    town = ui("Town"),
    base = ui("Base");
  let grid,
    worker,
    snapshot,
    sheets,
    result,
    rows,
    version = 0;
  function reset() {
    version++;
    worker?.terminate();
    worker = snapshot = sheets = result = rows = null;
    ui("Results").hidden =
      sheet.hidden =
      town.hidden =
      ui("Compare").hidden =
        true;
    base.disabled =
      sheet.disabled =
      town.disabled =
      ui("Compare").disabled =
        false;
    ui("Bundle").onclick = null;
    ui("Mode").value = "add";
    base.value = "draft";
    base.hidden = true;
  }
  function close() {
    reset();
    panel.hidden = true;
  }
  ui("Close").onclick = close;
  function fail(error) {
    status.textContent = error.message || "Не удалось прочитать файл.";
    ui("Results").hidden = true;
    base.disabled =
      sheet.disabled =
      town.disabled =
      ui("Compare").disabled =
        false;
  }
  function openWorkbook(input) {
    reset();
    ui("Filename").textContent = input.name;
    ui("Bundle").onclick = async () => {
      if (
        !(await confirmAction(
          "Перейти к импорту набора?",
          "В очередь попадёт вся книга, без отбора отдельных ячеек. На следующем шаге можно добавить контуры и планы. До подтверждения база не изменится.",
          "Перейти",
        ))
      )
        return;
      close();
      prepareBundle(input);
    };
    panel.hidden = false;
    const current = version;
    if (!input) return;
    status.textContent = "Читаем листы Excel…";
    try {
      worker = new Worker("/admin/import-worker.js?v=excel-7");
      worker.onerror = () => {
        reset();
        fail(Error("Ошибка обработки Excel. Выберите файл заново."));
      };
      worker.onmessage = ({ data }) => {
        if (version !== current) return;
        if (data.error) return fail(Error(data.error));
        if (data.sheets) {
          sheets = data.sheets;
          sheet.replaceChildren(...sheets.map((s, i) => new Option(s.name, i)));
          sheet.selectedIndex = Math.max(
            0,
            sheets.findIndex((s) => s.name.trim().toLowerCase() === "сводный"),
          );
          base.hidden = sheet.hidden = ui("Compare").hidden = false;
          base.options[1].disabled = !latestRelease();
          compare(true);
        } else {
          result = data.result;
          base.disabled =
            sheet.disabled =
            town.disabled =
            ui("Compare").disabled =
              false;
          ui("Results").hidden = false;
          grid ??= createImportTable(ui("Table"));
          grid.styled.catch(fail);
          render();
        }
      };
      worker.postMessage({ excel: { file: input } });
    } catch (error) {
      fail(error);
    }
  }
  async function compare(autoTown = false) {
    const current = version;
    const index = sheet.selectedIndex,
      meta = sheets[index];
    ui("Results").hidden = true;
    base.disabled =
      sheet.disabled =
      town.disabled =
      ui("Compare").disabled =
        true;
    status.textContent = "Сравниваем с рабочей базой…";
    try {
      const published = base.value === "published";
      const data = published
        ? await api("/versions/" + latestRelease())
        : await api("?view=editor");
      if (published) data.site = { tableFilters: [] };
      if (version !== current) return;
      snapshot = data;
      const previous = town.value;
      town.replaceChildren(
        new Option("Выберите поселение", ""),
        ...data.settlements.map((s) => new Option(s.name, s.id)),
      );
      town.hidden = meta.hasTown;
      if (!meta.hasTown) {
        town.value = autoTown
          ? data.settlements.find(
              (s) => s.name.toLowerCase() === meta.name.trim().toLowerCase(),
            )?.id || ""
          : previous;
        if (!town.value)
          return fail(
            Error(
              "На листе нет столбца «Поселение». Выберите поселение для сравнения.",
            ),
          );
      }
      worker.postMessage({
        excel: {
          index,
          fallback: town.value,
          snapshot: { settlements: data.settlements, records: data.records },
        },
      });
    } catch (error) {
      if (version === current) fail(error);
    }
  }
  sheet.onchange = () => compare(true);
  base.onchange = town.onchange = ui("Compare").onclick = () => compare();
  function render() {
    const published = base.value === "published";
    const mode = published ? "replace" : ui("Mode").value;
    ui("Mode").hidden = ui("Apply").hidden = published;
    rows = planExcel(result, snapshot.records, mode);
    const added = rows.filter((r) => r.action === "create").length;
    const removed = rows.filter((r) => r.action === "archive").length;
    const manual = new Set(
      snapshot.records.filter((r) => r.localEdit).map((r) => r.id),
    );
    const touched = rows.filter((r) => manual.has(r.id)).length;
    ui("Counts").textContent =
      "Добавить: " +
      added +
      " · Изменить: " +
      (rows.length - added - removed) +
      " · В архив: " +
      removed;
    ui("Hint").textContent =
      {
        add: "Добавятся новые усадьбы и заполнятся пустые поля. Заполненные значения сохранятся.",
        delete:
          "В архив уйдут только усадьбы, которых нет на листе. Остальные записи сохранятся без правок.",
        replace:
          "Добавятся новые усадьбы, заполненные ячейки Excel заменят значения в черновике. Отсутствующие усадьбы уйдут в архив. Пустые ячейки Excel пропускаются.",
      }[mode] +
      (mode !== "add"
        ? " Учитываются только поселения на выбранном листе."
        : "") +
      (touched ? " Затронуто усадеб с ручными правками: " + touched + "." : "");
    if (published) {
      ui("Counts").textContent =
        "Только в Excel: " +
        added +
        " · Усадеб с правками в заполненных полях: " +
        (rows.length - added - removed) +
        " · Только на сайте: " +
        removed;
      ui("Hint").textContent =
        "Сравнение с публикацией №" +
        latestRelease() +
        ". Для импорта выберите рабочий черновик.";
    }
    const blocked = !published && mode !== "add" && result.issues.length > 0;
    status.textContent =
      "Усадеб в базе: " +
      snapshot.records.length +
      " · Совпадений по поселению и номеру: " +
      result.matched +
      (result.ignored.length
        ? ". Пропущены столбцы: " + result.ignored.join(", ")
        : "") +
      (blocked ? ". Исправьте ошибки листа перед удалением или заменой." : "");
    const warnings = ui("Warnings");
    warnings.hidden = !result.issues.length;
    warnings.open = result.issues.length > 0 && result.issues.length <= 3;
    warnings.querySelector("summary").textContent =
      "Ошибки при сверке: " + result.issues.length;
    warnings.querySelector("ol").replaceChildren(
      ...result.issues.map((r) => {
        const li = document.createElement("li");
        li.textContent =
          "Строка " +
          r.line +
          " · " +
          r.city +
          " № " +
          r.num +
          " · " +
          r.label +
          (r.value != null ? " «" + r.value + "»" : "");
        return li;
      }),
    );
    const blanks = ui("Blanks");
    blanks.hidden = !result.blanks.length;
    blanks.querySelector("summary").textContent =
      "В Excel пусто, в базе заполнено · Полей: " +
      result.blanks.length +
      " · Усадеб: " +
      new Set(result.blanks.map((r) => r.id)).size +
      ". Значения сохранятся";
    blanks.querySelector("ol").replaceChildren(
      ...result.blanks.map((r) => {
        const li = document.createElement("li");
        li.textContent =
          "Строка " +
          r.line +
          " · " +
          r.city +
          " № " +
          r.num +
          " · " +
          r.label +
          " — " +
          r.old;
        return li;
      }),
    );
    ui("Apply").disabled = published || !rows.length || blocked;
    ui("Empty").hidden = !!rows.length;
    ui("Table").hidden = !rows.length;
    ui("Empty").textContent = published
      ? "В распознанных непустых полях нет расхождений."
      : mode === "add"
        ? "Новых усадеб и пустых полей для заполнения нет." +
          (result.changes.length
            ? " Замены заполненных значений доступны в режиме «Полностью заменить»."
            : "")
        : mode === "delete"
          ? "Нет усадеб для переноса в архив."
          : "Нет изменений для применения.";
    if (rows.length) grid.show(snapshot, rows);
  }
  ui("Mode").onchange = render;
  ui("Apply").onclick = async () => {
    const summary = ui("Counts").textContent;
    if (
      !(await confirmAction(
        "Применить все изменения листа?",
        summary +
          ". " +
          ui("Hint").textContent +
          " Поиск и фильтры не ограничивают применение. Сайт обновится только после публикации.",
        "Применить",
      ))
    )
      return;
    panel.inert = true;
    try {
      await api("/records/bulk", {
        method: "PATCH",
        body: JSON.stringify({ revision: snapshot.revision, rows }),
      });
      close();
      await refresh();
      toast("Черновик сохранён. " + summary);
    } catch (error) {
      if (panel.hidden)
        toast("Черновик сохранён. Обновите страницу для просмотра.", true);
      else status.textContent = error.message + " Нажмите «Сравнить заново».";
    } finally {
      panel.inert = false;
    }
  };
  return openWorkbook;
}
