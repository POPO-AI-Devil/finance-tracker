import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as previewCsvApi } from "@/app/api/import/csv/preview/route";
import { POST as executeCsvApi } from "@/app/api/import/csv/route";
import { listSnapshots } from "@/lib/backup";
import { listPurchases } from "@/lib/queries";

let tempDir: string;

function resetDbSingleton() {
  globalThis.__financeSqlite?.close();
  delete globalThis.__financeDb;
  delete globalThis.__financeSqlite;
  delete globalThis.__financeDbPath;
  delete globalThis.__financeDbInitialized;
  delete globalThis.__financeBackupLock;
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(tmpdir(), "finance-import-api-"));
  vi.stubEnv("FINANCE_DB_PATH", path.join(tempDir, "finance.db"));
  resetDbSingleton();
});

afterEach(() => {
  resetDbSingleton();
  vi.unstubAllEnvs();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("CSV import API routes and request guard", () => {
  it("blocks cross-site (403) and non-JSON (415) requests and enforces configurable size limit (413)", async () => {
    const validBody = JSON.stringify({ csvText: "名称,金额,日期\n咖啡,20,2026-12-22" });

    for (const handler of [previewCsvApi, executeCsvApi]) {
      const crossSite = await handler(
        new Request("http://127.0.0.1:3000/api/import/csv", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "https://evil.example",
            "Sec-Fetch-Site": "cross-site",
            "Content-Type": "application/json",
          },
          body: validBody,
        }),
      );
      expect(crossSite.status).toBe(403);

      const badContentType = await handler(
        new Request("http://127.0.0.1:3000/api/import/csv", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "http://127.0.0.1:3000",
            "Content-Type": "multipart/form-data",
          },
          body: validBody,
        }),
      );
      expect(badContentType.status).toBe(415);
    }

    vi.stubEnv("CSV_IMPORT_MAX_MB", "0.0009765625"); // 1 KB
    const oversizedBody = JSON.stringify({
      csvText: `名称,金额,日期\n${"咖啡".repeat(500)},20,2026-12-22`,
    });

    for (const handler of [previewCsvApi, executeCsvApi]) {
      const res = await handler(
        new Request("http://127.0.0.1:3000/api/import/csv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: oversizedBody,
        }),
      );
      expect(res.status).toBe(413);
    }
  });

  it("supports preview -> strict rollback (422) -> confirmed import (200) flow", async () => {
    const badCsv = "名称,金额,日期\n正常商品,30.00,2026-12-22\n错日期,10.00,2026-02-29";
    const previewRes = await previewCsvApi(
      new Request("http://localhost/api/import/csv/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText: badCsv }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewData = await previewRes.json();
    expect(previewData.summary).toMatchObject({ totalRows: 2, readyCount: 1, errorCount: 1 });

    // Missing confirm: true -> 400
    const noConfirm = await executeCsvApi(
      new Request("http://localhost/api/import/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText: badCsv }),
      }),
    );
    expect(noConfirm.status).toBe(400);

    // Strict rollback -> 422 and 0 rows committed
    const rollbackRes = await executeCsvApi(
      new Request("http://localhost/api/import/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, csvText: badCsv }),
      }),
    );
    expect(rollbackRes.status).toBe(422);
    expect(await rollbackRes.json()).toMatchObject({
      ok: false,
      rolledBack: true,
      importedCount: 0,
      failedCount: 1,
    });
    expect(listPurchases()).toHaveLength(0);

    // Valid import -> 200 with pre-import snapshot
    const goodRes = await executeCsvApi(
      new Request("http://localhost/api/import/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          csvText: "名称,金额,日期,分类\n键盘,299.00,2026-12-22,数码",
        }),
      }),
    );
    expect(goodRes.status).toBe(200);
    expect(await goodRes.json()).toMatchObject({
      ok: true,
      rolledBack: false,
      importedCount: 1,
    });
    expect(listPurchases()).toHaveLength(1);
    expect(listSnapshots()).toHaveLength(1);
  });

  it("rejects CSV files exceeding CSV_IMPORT_MAX_ROWS with 400 on preview and execute", async () => {
    vi.stubEnv("CSV_IMPORT_MAX_ROWS", "2");
    const csvText = "名称,金额,日期\nA,10,2026-12-22\nB,20,2026-12-22\nC,30,2026-12-22";

    const previewRes = await previewCsvApi(
      new Request("http://localhost/api/import/csv/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText }),
      }),
    );
    expect(previewRes.status).toBe(400);
    expect((await previewRes.json()).error).toContain("最多 2 行");

    const execRes = await executeCsvApi(
      new Request("http://localhost/api/import/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, csvText }),
      }),
    );
    expect(execRes.status).toBe(400);
    expect((await execRes.json()).error).toContain("最多 2 行");
  });

  it("rejects disallowed Data URLs, binary payloads, >64 cols, >4096 cells, oversized forceImportRows with 400, and handles prototype keys safely", async () => {
    const pdfDataUrl = `data:application/pdf;base64,${Buffer.from("%PDF-1.7\n").toString("base64")}`;
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]).toString("base64");
    const overColsCsv = `${Array.from({ length: 65 }, (_, i) => `h${i}`).join(",")}\n1`;
    const overCellCsv = `名称,金额,日期\n${"x".repeat(4097)},10,2026-12-22`;

    for (const payload of [
      { csvBase64: pdfDataUrl },
      { csvBase64: pngBase64 },
      { csvText: overColsCsv },
      { csvText: overCellCsv },
    ]) {
      const previewRes = await previewCsvApi(
        new Request("http://localhost/api/import/csv/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      expect(previewRes.status).toBe(400);

      const execRes = await executeCsvApi(
        new Request("http://localhost/api/import/csv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, confirm: true }),
        }),
      );
      expect(execRes.status).toBe(400);
    }

    vi.stubEnv("CSV_IMPORT_MAX_ROWS", "2");
    const tooManyForceRowsRes = await previewCsvApi(
      new Request("http://localhost/api/import/csv/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText: "名称,金额,日期\nA,10,2026-12-22",
          forceImportRows: [1, 2, 3],
        }),
      }),
    );
    expect(tooManyForceRowsRes.status).toBe(400);
    expect((await tooManyForceRowsRes.json()).error).toContain("forceImportRows");

    // Prototype keys in JSON categoryActions must not pollute Object.prototype or crash
    const protoBody = '{"csvText":"名称,金额,日期,分类\\n测试,10,2026-12-22,toString","categoryActions":{"__proto__":"fallback","constructor":"fallback","toString":"fallback"}}';
    const protoRes = await previewCsvApi(
      new Request("http://localhost/api/import/csv/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: protoBody,
      }),
    );
    expect(protoRes.status).toBe(200);
    const protoPreview = await protoRes.json();
    expect(protoPreview.rows[0]).toMatchObject({
      rawCategory: "toString",
      resolvedCategoryName: "其他",
      categoryResolution: "fallback",
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
