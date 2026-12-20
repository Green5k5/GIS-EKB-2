export function patches(changes, records) {
  const byId = new Map(records.map((r) => [r.id, r])),
    edits = new Map();
  for (const { id, group, prop, value, selected } of changes) {
    if (!selected) continue;
    if (!edits.has(id)) edits.set(id, { id, changes: {} });
    const patch = edits.get(id).changes;
    if (group) (patch[group] ??= { ...byId.get(id)[group] })[prop] = value;
    else patch[prop] = value;
  }
  return [...edits.values()];
}
export function initExcelReview({
  api,
  refresh,
  confirmAction,
  toast,
  esc,
  showEditor,
}) {
  const ui = (name) => document.getElementById("excel" + name);
  const dialog = ui("Review"),
    status = ui("Status"),
    file = ui("File"),
    sheet = ui("Sheet"),
    town = ui("Town");
  const size = 80;
  let worker,
    snapshot,
    sheets,
    result,
    page,
    filtered,
    saving = false,
    version = 0;
  const message =
    "Сопоставление по поселению и номеру усадьбы. Пустые ячейки пропускаются. Ручные правки по умолчанию не выбраны.";
  const show = (v) =>
    v === true ? "Да" : v === false ? "Нет" : String(v ?? "") || "—";
  function reset() {
    version++;
    worker?.terminate();
    worker = snapshot = sheets = result = filtered = null;
    ui("Results").hidden =
      sheet.hidden =
      town.hidden =
      ui("Compare").hidden =
        true;
    status.textContent = message;
  }
  ui("Open").onclick = () => {
    reset();
    file.value = "";
    dialog.showModal();
  };
  ui("Close").onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (saving) e.preventDefault();
  };
  dialog.onclose = reset;
  function fail(error) {
    status.textContent = error.message || "Не удалось прочитать файл.";
    ui("Results").hidden = true;
    sheet.disabled = town.disabled = ui("Compare").disabled = false;
  }
  file.onchange = async () => {
    reset();
    const current = version,
      input = file.files[0];
    if (!input) return;
    status.textContent = "Читаем листы Excel…";
    try {
      worker = new Worker("/admin/import-worker.js?v=excel-1");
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
          sheet.hidden = ui("Compare").hidden = false;
          compare(true);
        } else {
          result = data.result;
          sheet.disabled = town.disabled = ui("Compare").disabled = false;
          const { matched, changes, issues, same, ignored } = result;
          status.textContent =
            "Совпало усадеб: " +
            matched +
            " · С изменениями: " +
            new Set(changes.map((r) => r.id)).size +
            " · Изменений: " +
            changes.length +
            " · Без изменений: " +
            same.length +
            " · На проверку: " +
            issues.length +
            ". " +
            message +
            (ignored.length ? " Не распознаны: " + ignored.join(", ") : "");
          ui("Filter").value = changes.length
            ? "changes"
            : issues.length
              ? "issues"
              : "same";
          ui("Query").value = "";
          ui("Field").replaceChildren(
            new Option("Все поля", ""),
            ...[...new Set(changes.map((r) => r.label))]
              .sort()
              .map((v) => new Option(v, v)),
          );
          ui("Results").hidden = false;
          filter();
        }
      };
      worker.postMessage({ excel: { file: input } });
    } catch (error) {
      fail(error);
    }
  };
  async function compare(autoTown = false) {
    const current = version;
    const index = sheet.selectedIndex,
      meta = sheets[index];
    ui("Results").hidden = true;
    sheet.disabled = town.disabled = ui("Compare").disabled = true;
    status.textContent = "Сравниваем с рабочей базой…";
    try {
      const data = await api("?view=editor");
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
  town.onchange = ui("Compare").onclick = () => compare();
  function filter() {
    const mode = ui("Filter").value,
      query = ui("Query").value.trim().toLowerCase();
    const editable = mode === "changes" || mode === "manual";
    ui("All").hidden = ui("None").hidden = ui("Field").hidden = !editable;
    const field = editable && ui("Field").value;
    const source =
      mode === "manual" ? result.changes.filter((r) => r.manual) : result[mode];
    filtered = source.filter(
      (r) =>
        (!field || r.label === field) &&
        (!query ||
          [r.num, r.city, r.owner, r.label, show(r.old), show(r.value)]
            .join(" ")
            .toLowerCase()
            .includes(query)),
    );
    page = 0;
    render();
  }
  function count() {
    const n = result.changes.reduce((a, r) => a + Number(r.selected), 0);
    ui("Apply").textContent = "Принять выбранные (" + n + ")";
    ui("Apply").disabled = !n || saving;
  }
  function render() {
    const start = page * size;
    ui("Rows").innerHTML =
      filtered
        .slice(start, start + size)
        .map(
          (r, i) =>
            "<tr><td>" +
            ("selected" in r
              ? '<input type="checkbox" aria-label="Принять изменение" data-index="' +
                (start + i) +
                '" ' +
                (r.selected ? "checked" : "") +
                ">"
              : "—") +
            "</td><td>" +
            r.line +
            "</td><td>" +
            esc(r.city) +
            " № " +
            esc(r.num) +
            "<small>" +
            esc(r.owner) +
            "</small></td><td>" +
            esc(r.label) +
            (r.manual ? "<small>Ручная правка в карточке</small>" : "") +
            "</td><td>" +
            esc(show(r.old)) +
            "</td><td>" +
            esc(show(r.value)) +
            "</td></tr>",
        )
        .join("") || '<tr><td colspan="6">Нет строк для отображения</td></tr>';
    ui("Page").textContent = filtered.length
      ? start +
        1 +
        "–" +
        Math.min(start + size, filtered.length) +
        " из " +
        filtered.length
      : "0";
    ui("Prev").disabled = !page;
    ui("Next").disabled = start + size >= filtered.length;
    ui("Rows").closest("div").scrollTop = 0;
    count();
  }
  ui("Rows").onchange = (e) => {
    filtered[e.target.dataset.index].selected = e.target.checked;
    count();
  };
  ui("Query").oninput = ui("Filter").onchange = ui("Field").onchange = filter;
  ui("Prev").onclick = () => {
    page--;
    render();
  };
  ui("Next").onclick = () => {
    page++;
    render();
  };
  for (const name of ["All", "None"])
    ui(name).onclick = () => {
      for (const row of filtered) row.selected = name === "All";
      render();
    };
  ui("Apply").onclick = async () => {
    if (saving) return;
    const rows = patches(result.changes, snapshot.records);
    const selected = result.changes.filter((r) => r.selected);
    if (
      !rows.length ||
      !(await confirmAction(
        "Обновить рабочую базу?",
        "Усадеб: " +
          rows.length +
          ". Выбрано полей на всех страницах и во всех фильтрах: " +
          selected.length +
          ". Из них в карточках с ручными правками: " +
          selected.filter((r) => r.manual).length +
          ". Для показа на сайте потребуется публикация.",
        "Принять изменения",
      ))
    )
      return;
    saving = true;
    dialog.inert = true;
    try {
      await api("/records/bulk", {
        method: "PATCH",
        body: JSON.stringify({ revision: snapshot.revision, rows }),
      });
      dialog.close();
      await refresh();
      showEditor();
      toast(
        "Обновлено усадеб: " +
          rows.length +
          ". Изменения сохранены в рабочей базе.",
      );
    } catch (error) {
      if (dialog.open)
        status.textContent =
          error.message + " Нажмите «Сравнить заново» для обновления данных.";
      else toast("Правки сохранены. Обновите страницу для просмотра.", true);
    } finally {
      saving = false;
      dialog.inert = false;
    }
  };
}
