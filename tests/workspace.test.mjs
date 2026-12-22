import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";
import sharp from "sharp";
import { zipSync } from "fflate";
const port = 3100 + Math.floor(Math.random() * 500),
  base = "http://127.0.0.1:" + port,
  root = "/api/admin/workspace";
const directory = path.resolve("data/test-" + Date.now());
let cookie = "",
  csrf = "";
async function request(
  route,
  { method = "GET", body, raw = false, headers = {} } = {},
) {
  const response = await fetch(base + route, {
    method,
    headers: {
      cookie,
      Origin: base,
      "X-CSRF-Token": csrf,
      ...(!raw && body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body ? (raw ? body : JSON.stringify(body)) : undefined,
  });
  const result = await response.json();
  return { response, result };
}
async function call(route, options) {
  const { response, result } = await request(root + route, options);
  assert.ok(response.ok, JSON.stringify(result));
  return result;
}
function table(
  rows = [
    ["1", "Иванов", 100],
    ["2a", "Петров", 150],
  ],
) {
  const b = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    b,
    XLSX.utils.aoa_to_sheet([
      ["№ усадьбы", "Фамилия владельца", "Площадь (кв. саж.)"],
      ...rows,
    ]),
    "Уктус",
  );
  return XLSX.write(b, { type: "buffer", bookType: "xlsx" });
}
async function batch(bytes = table(), zip = false) {
  const b = await call("/batches", { method: "POST", body: {} });
  await call("/batches/" + b.id + "/files", {
    method: "POST",
    raw: true,
    body: bytes,
    headers: { "X-File-Name": zip ? "data.zip" : "data.xlsx" },
  });
  await call("/batches/" + b.id + "/analyze", { method: "POST" });
  for (let i = 0; i < 100; i++) {
    const status = await call("/batches/" + b.id);
    if (status.status === "error") throw new Error(status.error);
    if (status.status === "ready") return status;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("Analysis timeout");
}

test("workspace: isolated end-to-end import, edits, conflicts, publication, backup and restore", async () => {
  await fs.mkdir(directory, { recursive: true });
  const server = spawn(process.execPath, ["server/server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      ADMIN_KEY: "integration-test-only",
      DB_PATH: path.join(directory, "test.sqlite"),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let output = "";
  server.stderr.on("data", (b) => (output += b));
  server.stdout.on("data", (b) => (output += b));
  try {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(base + "/api/admin/session")).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal((await request(root)).response.status, 401);
    const login = await request("/api/admin/login", {
      method: "POST",
      body: { key: "integration-test-only" },
    });
    cookie = login.response.headers
      .getSetCookie()
      .map((s) => s.split(";")[0])
      .join("; ");
    csrf = decodeURIComponent(cookie.match(/gis_csrf=([^;]+)/)[1]);
    let prepared = await batch(zipSync({ "nested/data.xlsx": table() }), true);
    assert.equal(prepared.result.summary.records, 2);
    assert.equal(prepared.result.summary.unmatched, 2);
    await call("/batches/" + prepared.id + "/apply", {
      method: "POST",
      body: {},
    });
    let state = await call("");
    assert.equal(state.records.length, 2);
    assert.equal(state.records[1].num, "2a");
    const id = state.records[0].id;
    const shape = {
      type: "Polygon",
      coordinates: [
        [
          [60, 56],
          [60, 56.01],
          [60.01, 56.01],
          [60.01, 56],
          [60, 56],
        ],
      ],
    };
    const added = await call("/records", {
      method: "POST",
      body: {
        num: "3",
        settlementId: "uktus",
        surname: "Новая усадьба",
        geometry: shape,
      },
    });
    const withNew = await call("");
    assert.equal(withNew.records.length, 3);
    assert.ok(withNew.records.find((r) => r.id === added.id).plotId);
    await call("/records/" + added.id, { method: "DELETE" });
    assert.equal((await call("")).records.length, 2);
    const archived = await call("/archive");
    assert.ok(archived.records.some(r=>r.id===added.id));
    await call("/archive/records/"+added.id,{method:"POST"});
    assert.equal((await call("")).records.find(r=>r.id===added.id).num,"3");
    await call("/records/"+added.id,{method:"DELETE"});
    const image = await call("/image", {
      method: "POST",
      raw: true,
      body: await sharp({
        create: { width: 4, height: 4, channels: 4, background: "#ffffff" },
      })
        .png()
        .toBuffer(),
    });
    const overlay = await call("/overlays", {
      method: "POST",
      body: {
        name: "Пробный план",
        fileUrl: image.fileUrl,
        bounds: [
          [56, 60],
          [56.01, 60.01],
        ],
        opacity: 0.6,
        rotation: 12,
        crop: [0.1, 0, 0, 0],
      },
    });
    assert.equal(image.width, 4);
    assert.equal(image.height, 4);
    assert.equal((await call("")).overlays[0].rotation, 12);
    await call("/overlays/" + overlay.id, {
      method: "PATCH",
      body: { rotation: 0, opacity: 0.8 },
    });
    assert.equal((await call("")).overlays[0].opacity, 0.8);
    const firstRelease = (
      await call("/publish", { method: "POST", body: { note: "Initial" } })
    ).id;
    const live = await call("/versions/"+firstRelease);
    assert.equal(live.overlays[0].id,overlay.id);
    await call("/overlays/"+overlay.id,{method:"DELETE"});
    assert.equal((await call("")).overlays.length,0);
    const planArchive = await call("/archive");
    assert.equal(planArchive.plans[0].name,"Пробный план");
    await call("/archive/plans/"+planArchive.plans[0].id,{method:"POST"});
    assert.deepEqual((await call("")).overlays,live.overlays);
    const releases = (await call("")).releases.length;
    await call("/restore/"+firstRelease,{method:"POST",body:{draftOnly:true}});
    assert.equal((await call("")).releases.length,releases);
    // Replacing pixels must not alter geographic registration or published images.
    const beforeReplacement = (await call("")).overlays.find(
      (o) => o.id === overlay.id,
    );
    const transparent = await call("/image", {
      method: "POST",
      raw: true,
      body: await sharp({
        create: {
          width: 4,
          height: 4,
          channels: 4,
          background: { r: 255, g: 0, b: 0, alpha: 0.25 },
        },
      })
        .png()
        .toBuffer(),
    });
    assert.ok(transparent.fileUrl.endsWith(".png"));
    await call("/overlays/" + overlay.id, {
      method: "PATCH",
      body: { fileUrl: transparent.fileUrl },
    });
    const afterReplacement = (await call("")).overlays.find(
      (o) => o.id === overlay.id,
    );
    assert.deepEqual(
      { ...afterReplacement, fileUrl: beforeReplacement.fileUrl },
      beforeReplacement,
    );
    assert.equal(
      (await request("/api/public/bootstrap")).result.overlays.find(
        (o) => o.id === overlay.id,
      ).fileUrl,
      image.fileUrl,
    );
    const downloaded = await fetch(
      base +
        root +
        "/image.png?" +
        new URLSearchParams({ fileUrl: transparent.fileUrl, name: "План" }),
      { headers: { cookie } },
    );
    assert.equal(downloaded.headers.get("content-type"), "image/png");
    assert.match(downloaded.headers.get("content-disposition"), /attachment/);
    const exported = await sharp(Buffer.from(await downloaded.arrayBuffer()))
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(exported.info.width, 4);
    assert.equal(exported.info.height, 4);
    assert.equal(exported.data[3], 64);
    assert.equal((await fetch(base + transparent.fileUrl)).status, 200);
    const copied = await call("/images/copy", {
      method: "POST",
      body: { fileUrl: transparent.fileUrl },
    });
    assert.notEqual(copied.fileUrl, transparent.fileUrl);
    assert.deepEqual(
      await fs.readFile(path.resolve("." + copied.fileUrl)),
      await fs.readFile(path.resolve("." + transparent.fileUrl)),
    );
    assert.equal(
      (
        await request(root + "/images/copy", {
          method: "POST",
          body: { fileUrl: "/data/uploads/../../.env" },
        })
      ).response.status,
      422,
    );
    await call("/records/" + id, {
      method: "PATCH",
      body: { surname: "Ручная правка", notes: "Сохранить" },
    });
    assert.equal(
      (await request("/api/public/bootstrap")).result.records[0].surname,
      "Иванов",
    );
    prepared = await batch();
    assert.equal(prepared.result.conflicts.length, 1);
    const applied = await call("/batches/" + prepared.id + "/apply", {
      method: "POST",
      body: {},
    });
    assert.equal(applied.kept, 1);
    assert.equal((await call("")).records[0].surname, "Ручная правка");
    prepared = await batch();
    await call("/records/" + id, {
      method: "PATCH",
      body: { notes: "Изменилось после проверки" },
    });
    assert.equal(
      (
        await request(root + "/batches/" + prepared.id + "/apply", {
          method: "POST",
          body: {},
        })
      ).response.status,
      409,
    );
    assert.equal(
      (
        await request(root + "/records/" + id, {
          method: "PATCH",
          body: {
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [1, 1],
                  [2, 2],
                ],
              ],
            },
          },
        })
      ).response.status,
      422,
    );
    const reset = await call("/reset", { method: "POST" });
    assert.ok(
      (await fs.stat(path.join("data/backups", reset.backup))).size > 0,
    );
    assert.equal(
      (await request("/api/public/bootstrap")).result.records.length,
      0,
    );
    prepared = await batch();
    await call("/batches/" + prepared.id + "/apply", {
      method: "POST",
      body: {},
    });
    state = await call("");
    assert.equal(state.records.length, 2);
    assert.equal(state.records[0].surname, "Иванов");
    await call("/restore/" + firstRelease, { method: "POST" });
    assert.equal(
      (await request("/api/public/bootstrap")).result.records.length,
      2,
    );
    for (const asset of ["/admin/site-editor.js", "/admin/site-editor.css", "/admin/editor-table.js",
      "/admin/editor-dom.js", "/admin/editor-glossary.js", "/admin/editor-filters.js", "/assets/glossary-icons.svg"]) {
      assert.equal((await fetch(base + asset)).status, 200, asset);
    }
    const siteBefore = await call("");
    const rowId = siteBefore.records[0].id;
    const bulk = (rows) => request(root + "/records/bulk", {
      method: "PATCH", body: { revision: siteBefore.revision, rows },
    });
    const row = { id: rowId, changes: { notes: "Исправлено в таблице" } };
    assert.equal((await bulk([row, { id: 99999999, changes: { notes: "Нет строки" } }])).response.status, 422);
    assert.equal((await call("")).records[0].notes, siteBefore.records[0].notes);
    assert.ok((await bulk([row])).response.ok);
    assert.equal((await bulk([row])).response.status, 409);
    const iconBuffer = await sharp({
      create: { width: 96, height: 96, channels: 4, background: { r: 64, g: 120, b: 100, alpha: 1 } },
    }).png().toBuffer();
    const glossary = [
      { term: "Тест", category: "Категория", description: "Определение",
        aliases: ["Синоним"], filterKey: "", filterValue: "", icon: "coins" },
      { term: "Мой значок", category: "Категория", description: "Описание",
        aliases: [], filterKey: "", filterValue: "", icon: "data:image/png;base64," + iconBuffer.toString("base64") },
    ];
    const draftBefore = await call("");
    const site = { glossary, filters: [{ key: "settlement", title: "Исторические поселения",
      sort: "alpha", limit: 5, inline: false, hiddenValues: [] }], tableFilters: ["num"],
      areaFilter: true, areaFilterTitle: "Размер участков" };
    const editor = (changes) => request(root + "/editor", {
      method: "PATCH", body: { revision: draftBefore.revision, ...changes },
    });
    const pendingRecord = { id: rowId, changes: { notes: "Черновик из таблицы" } };
    const invalidIcon = { ...glossary[0], icon: "https://example.com/icon.svg" };
    assert.equal((await editor({ site: { glossary: [invalidIcon] }, records: [pendingRecord] })).response.status, 422);
    assert.equal((await editor({ site, records: [pendingRecord, { id: 99999999, changes: { notes: "Нет строки" } }] })).response.status, 422);
    const afterFailures = await call("");
    assert.equal(afterFailures.records[0].notes, row.changes.notes);
    assert.deepEqual(afterFailures.site, draftBefore.site);
    const overview = await request(root + "?view=overview");
    assert.equal(overview.response.headers.get("content-encoding"), "gzip");
    assert.equal(overview.response.headers.get("cache-control"), "no-store");
    assert.equal(overview.result.site, undefined);
    assert.equal(overview.result.records[0].sourceData, undefined);
    assert.deepEqual(overview.result.plots, draftBefore.plots);
    const editorData = await call("?view=editor");
    assert.equal(editorData.revision, draftBefore.revision);
    assert.deepEqual(editorData.records, draftBefore.records);
    assert.deepEqual(editorData.site, draftBefore.site);
    assert.equal(editorData.plots, undefined);
    const draftBytes = Buffer.from(JSON.stringify({ revision: draftBefore.revision, site, records: [pendingRecord] }));
    const split = draftBytes.indexOf(Buffer.from(pendingRecord.changes.notes)) + 1;
    assert.ok(split > 1);
    const streamedDraft = new ReadableStream({
      async start(controller) {
        controller.enqueue(draftBytes.subarray(0, split));
        await new Promise(resolve => setTimeout(resolve, 30));
        controller.enqueue(draftBytes.subarray(split));
        controller.close();
      },
    });
    const draftResponse = await fetch(base + root + "/editor", {
      method: "PATCH", duplex: "half", body: streamedDraft,
      headers: { cookie, Origin: base, "X-CSRF-Token": csrf, "Content-Type": "application/json" },
    });
    assert.ok(draftResponse.ok, await draftResponse.text());
    assert.equal((await editor({ site })).response.status, 409);
    const beforePublish = await request("/api/public/bootstrap");
    assert.deepEqual(beforePublish.result.site, siteBefore.site);
    const previousTag = beforePublish.response.headers.get("etag");
    assert.ok(previousTag);
    assert.equal(beforePublish.response.headers.get("content-encoding"), "gzip");
    const cached = await fetch(base + "/api/public/bootstrap", {
      headers: { "If-None-Match": previousTag },
    });
    assert.equal(cached.status, 304);
    assert.equal(await cached.text(), "");

    await call("/publish", { method: "POST", body: { note: "Редактор данных" } });
    const latest = await request("/api/public/bootstrap", {
      headers: { "If-None-Match": previousTag, "Accept-Encoding": "gzip;q=0" },
    });
    assert.equal(latest.response.status, 200);
    assert.notEqual(latest.response.headers.get("etag"), previousTag);
    assert.equal(latest.response.headers.get("content-encoding"), null);
    const published = latest.result;
    assert.deepEqual(published.site.glossary, glossary);
    assert.deepEqual(published.site.filters, site.filters);
    assert.deepEqual(published.site.tableFilters, ["num"]);
    assert.equal(published.site.areaFilter, true);
    assert.equal(published.site.areaFilterTitle, site.areaFilterTitle);
    assert.equal(published.records[0].notes, pendingRecord.changes.notes);
    await call("/restore/" + firstRelease, { method: "POST" });
    assert.deepEqual((await request("/api/public/bootstrap")).result.site, siteBefore.site);
    const zip = zipSync({ "../../escape.xlsx": table() });
    prepared = await batch(zip, true);
    assert.equal(prepared.status, "ready");
    const partial = await batch(
      table([
        ["716", "Зырянов", "166,(x)"],
        ["717", "Сосед", 99],
      ]),
    );
    assert.equal(partial.result.records.length, 2);
    assert.equal(partial.result.records[0].issues[0].code, "invalid_area");
    await call("/batches/" + partial.id + "/apply", {
      method: "POST",
      body: {},
    });
    const suspect = (await call("")).records.find((r) => r.num === "716");
    assert.equal(suspect.area_sazh, null);
    assert.equal(suspect.sourceData["Площадь (кв. саж.)"], "166,(x)");
    assert.ok(suspect.issues.length);
    await call("/records/" + suspect.id, {
      method: "PATCH",
      body: { area_sazh: 166.6 },
    });
    assert.equal(
      (await call("")).records.find((r) => r.id === suspect.id).issues.length,
      0,
    );
    const png = await sharp({
      create: { width: 8, height: 8, channels: 4, background: "#000000" },
    })
      .png()
      .toBuffer();
    const plans = await batch(zipSync({ "a.png": png, "b.png": png }), true);
    assert.equal(plans.result.overlays.length, 2);
    assert.ok((await call("/batches")).some((b) => b.id === plans.id));
    await call("/batches/" + plans.id + "/selection", {
      method: "PATCH",
      body: { planIds: [plans.result.overlays[1].sourceFileId] },
    });
    assert.deepEqual(
      (await call("/batches/" + plans.id)).result.selectedPlanIds,
      [plans.result.overlays[1].sourceFileId],
    );
    assert.deepEqual(plans.result.overlays[0].crop, [0, 0, 0, 0]);
    const previewFile = path.resolve("." + plans.result.overlays[0].fileUrl);
    const pixels = await sharp(await fs.readFile(previewFile))
      .ensureAlpha()
      .raw()
      .toBuffer();
    assert.equal(pixels[3], 255);
    const stagedOriginal = plans.result.overlays[1];
    const replacedBatch = await call(
      `/batches/${plans.id}/plans/${stagedOriginal.sourceFileId}/image`,
      { method: "PATCH", body: { fileUrl: transparent.fileUrl } },
    );
    const stagedReplaced = replacedBatch.result.overlays[1];
    assert.deepEqual(
      { ...stagedReplaced, fileUrl: stagedOriginal.fileUrl },
      stagedOriginal,
    );
    assert.notEqual(stagedReplaced.fileUrl, transparent.fileUrl);
    assert.deepEqual(replacedBatch.result.selectedPlanIds, [
      stagedOriginal.sourceFileId,
    ]);
    const removedPlan = plans.result.overlays[0].sourceFileId;
    await call("/batches/" + plans.id + "/plans/" + removedPlan, {
      method: "DELETE",
    });
    await assert.rejects(fs.stat(previewFile));
    const remaining = (await call("/batches/" + plans.id)).result.overlays;
    assert.equal(remaining.length, 1);
    await call("/batches/" + plans.id + "/apply", {
      method: "POST",
      body: { planIds: remaining.map((o) => o.sourceFileId) },
    });
    assert.ok((await call("")).overlays.some((o) => o.name === "b"));
    await call("/publish",{method:"POST",body:{note:"Перед сверкой"}});
    const beforeExcel = await call("?view=editor");
    const [first] = beforeExcel.records;
    const edits = [
      {action:"create",changes:{num:"excel-123",settlementId:first.settlementId,name:"Анна"}},
      {action:"archive",id:first.id},
    ];
    const applySheet = rows => call("/records/bulk",{method:"PATCH",body:{revision:beforeExcel.revision,rows}});
    await assert.rejects(applySheet([...edits, {action:"archive",id:first.id}]));
    assert.deepEqual((await call("?view=editor")).records,beforeExcel.records);
    await applySheet(edits);
    const afterExcel = await call("?view=editor");
    const stale = await request(root+"/publish",{method:"POST",body:{revision:beforeExcel.revision}});
    assert.equal(stale.response.status,409);
    assert.deepEqual(afterExcel.removedRecords.map(r=>r.id),[first.id]);
    assert.ok(afterExcel.changedRecordFields[afterExcel.records.find(r=>r.num==="excel-123").id].added);
    assert.ok((await request("/api/public/bootstrap")).result.records.some(r=>r.id===first.id));
    assert.equal((await fetch(base + "/.env")).status, 404);
    assert.equal((await fetch(base + "/server/gis-ekb.sqlite")).status, 404);
    assert.equal(
      (await fetch(base + "/data/backups/" + reset.backup)).status,
      404,
    );
  } finally {
    server.kill();
  }
});
