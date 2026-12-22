import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import iconv from "iconv-lite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as exportPurchasesApi } from "@/app/api/export/purchases/route";
import { GET as exportSubscriptionsApi } from "@/app/api/export/subscriptions/route";
import { getDb } from "@/db";
import { categories, charges, purchases, subscriptions } from "@/db/schema";
import { listSnapshots } from "@/lib/backup";
import { formatPurchasesCsv, formatSubscriptionsCsv } from "@/lib/csv";
import { listPurchases, listSubscriptions } from "@/lib/queries";
import { executeCsvImport } from "./execute";
import { previewCsvImport } from "./preview";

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
  tempDir = fs.mkdtempSync(path.join(tmpdir(), "finance-csv-import-"));
  vi.stubEnv("FINANCE_DB_PATH", path.join(tempDir, "finance.db"));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0));
  resetDbSingleton();
});

afterEach(() => {
  resetDbSingleton();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("CSV import preview, validation, category resolution, duplicates, and transactions", () => {
  it("imports GBK generic CSV with manual column mapping, refunds, currency symbols, and quotes/newlines", async () => {
    const csvLines = [
      "交易日期,商品名称,消费金额,分类,渠道,服务商,币种,原币金额,实付人民币,支付方式,备注",
      '2026/12/1,"手冲咖啡, 拿铁",￥38.50,餐饮,线下,Manner,CNY,38.50,￥38.50,微信,"第一行\n第二行"',
      '2026-12-02,云主机续费,"$20.00",云服务,官网/App,AWS,USD,"$20.00","￥145.00",信用卡,"含""双引号""备注"',
      "2026-12-03,退款订单,-￥19.90,餐饮,淘宝,店铺A,CNY,-19.90,-￥19.90,支付宝,商家退款",
      '2026-12-04,无效金额,"1,23",餐饮,淘宝,,CNY,,"1,23",支付宝,',
    ];
    const gbkBuffer = iconv.encode(csvLines.join("\r\n"), "gbk");
    const csvBase64 = gbkBuffer.toString("base64");

    const preview = previewCsvImport({
      csvBase64,
      columnMapping: {
        date: 0,
        name: 1,
        amount: 2,
        category: 3,
        channel: 4,
        provider: 5,
        currency: 6,
        originalAmount: 7,
        amountCny: 8,
        paymentMethod: 9,
        note: 10,
      },
    });

    expect(preview.sourceType).toBe("generic");
    expect(preview.detectedEncoding).toBe("gbk");
    expect(preview.summary).toEqual({
      totalRows: 4,
      readyCount: 2,
      duplicateCount: 0,
      refundCount: 1,
      errorCount: 1,
    });
    expect(preview.refundRows).toEqual([
      {
        rowNumber: 3,
        name: "退款订单",
        rawAmount: "-￥19.90",
        date: "2026-12-03",
        note: "商家退款",
      },
    ]);
    expect(preview.rows[0]).toMatchObject({
      status: "ready",
      name: "手冲咖啡, 拿铁",
      amountCents: 3850,
      date: "2026-12-01",
      note: "第一行\n第二行",
    });
    expect(preview.rows[1]).toMatchObject({
      status: "ready",
      currency: "USD",
      originalAmountCents: 2000,
      amountCents: 14500,
      note: '含"双引号"备注',
    });
    expect(preview.rows[3]).toMatchObject({
      status: "error",
      name: "无效金额",
    });
    expect(preview.rows[3].error).toContain("实付人民币");

    // Strict mode rolls back when any error row exists (0 rows written)
    const strictFail = await executeCsvImport({
      confirm: true,
      csvBase64,
      columnMapping: preview.columnMapping,
    });
    expect(strictFail).toMatchObject({
      ok: false,
      rolledBack: true,
      importedCount: 0,
      failedCount: 1,
    });
    expect(listPurchases()).toHaveLength(0);

    // Explicitly skipping error rows commits the 2 valid rows and skips refund + error
    const skipErrRes = await executeCsvImport({
      confirm: true,
      csvBase64,
      columnMapping: preview.columnMapping,
      skipErrorRows: true,
    });
    expect(skipErrRes).toMatchObject({
      ok: true,
      rolledBack: false,
      importedCount: 2,
      skippedCount: 2,
      refundSkippedCount: 1,
      errorSkippedCount: 1,
      failedCount: 0,
    });
    expect(skipErrRes.preImportSnapshot?.verified).toBe(true);
    expect(listSnapshots()).toHaveLength(1);
    expect(listPurchases()).toHaveLength(2);
  });

  it("handles unmatched categories (create vs fallback to 其他) and strict validation rules", async () => {
    const csvText = [
      "名称,金额,日期,分类",
      "猫粮,128.00,2026-12-10,宠物",
      "未知小物件,15.00,2026-12-11,冷门类别",
    ].join("\n");

    const preview = previewCsvImport({
      csvText,
      categoryActions: { 宠物: "create", 冷门类别: "fallback" },
    });
    expect(preview.unmatchedCategories).toEqual([
      {
        name: "宠物",
        count: 1,
        readyCount: 1,
        duplicateCount: 0,
        action: "create",
        validForCreate: true,
        validationError: undefined,
      },
      {
        name: "冷门类别",
        count: 1,
        readyCount: 1,
        duplicateCount: 0,
        action: "fallback",
        validForCreate: true,
        validationError: undefined,
      },
    ]);

    const result = await executeCsvImport({
      confirm: true,
      csvText,
      categoryActions: { 宠物: "create", 冷门类别: "fallback" },
    });
    expect(result.ok).toBe(true);
    expect(result.importedCount).toBe(2);
    expect(result.createdCategories.map((c) => c.name)).toEqual(["宠物"]);

    const imported = listPurchases();
    expect(imported.find((p) => p.name === "猫粮")?.categoryName).toBe("宠物");
    expect(imported.find((p) => p.name === "未知小物件")?.categoryName).toBe("其他");

    // Reuses src/lib/validation.ts rules (invalid calendar date, JPY fractional unit)
    const invalidPreview = previewCsvImport({
      csvText: [
        "名称,金额,日期,币种,原币金额",
        "闰年错误,10.00,2026-02-29,CNY,10.00",
        "日元小数,50.00,2026-12-12,JPY,100.5",
      ].join("\n"),
    });
    expect(invalidPreview.rows[0].status).toBe("error");
    expect(invalidPreview.rows[0].error).toContain("日期");
    expect(invalidPreview.rows[1].status).toBe("error");
    expect(invalidPreview.rows[1].error).toContain("JPY");
  });

  it("detects duplicates (same date + amount + name), skips by default, and allows forced import", async () => {
    const db = getDb();
    const [cat] = db.select().from(categories).all();
    const now = new Date().toISOString();
    db.insert(purchases)
      .values({
        name: "美式咖啡",
        amountCents: 2200,
        originalAmountCents: 2200,
        currency: "CNY",
        provider: "",
        paymentMethod: "",
        categoryId: cat.id,
        purchaseDate: "2026-12-20",
        channel: "线下",
        note: "",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const csvText = [
      "名称,金额,日期,分类",
      "美式咖啡,22.00,2026-12-20,餐饮",
      "新蛋糕,35.00,2026-12-20,餐饮",
    ].join("\n");

    const preview = previewCsvImport({ csvText });
    expect(preview.summary).toMatchObject({ readyCount: 1, duplicateCount: 1 });
    expect(preview.rows[0].status).toBe("duplicate");

    // Default import skips duplicate
    const defaultRes = await executeCsvImport({ confirm: true, csvText });
    expect(defaultRes).toMatchObject({
      ok: true,
      importedCount: 1,
      skippedCount: 1,
      duplicateSkippedCount: 1,
    });
    expect(listPurchases()).toHaveLength(2);

    // Forced import imports duplicate row
    const forcedRes = await executeCsvImport({
      confirm: true,
      csvText: "名称,金额,日期,分类\n美式咖啡,22.00,2026-12-20,餐饮",
      forceImportRows: [1],
    });
    expect(forcedRes).toMatchObject({
      ok: true,
      importedCount: 1,
      skippedCount: 0,
    });
    expect(listPurchases()).toHaveLength(3);
  });

  it("rolls back the entire SQLite transaction (including newly created categories) if any row insert fails", async () => {
    const db = getDb();
    const initialCatCount = db.select().from(categories).all().length;

    const csvText = [
      "名称,金额,日期,分类",
      "第一条正常,100.00,2026-12-18,全新事务分类",
      "第二条触发失败,200.00,2026-12-18,全新事务分类",
    ].join("\n");

    const result = await executeCsvImport({
      confirm: true,
      csvText,
      categoryActions: { 全新事务分类: "create" },
      onBeforeInsertRow: (rowNumber) => {
        if (rowNumber === 2) {
          throw new Error("模拟第 2 行数据库写入失败");
        }
      },
    });

    expect(result).toMatchObject({
      ok: false,
      rolledBack: true,
      importedCount: 0,
      failedCount: 1,
    });
    expect(result.failures[0]).toMatchObject({
      rowNumber: 2,
      name: "第二条触发失败",
      reason: "模拟第 2 行数据库写入失败",
    });
    expect(result.preImportSnapshot?.verified).toBe(true);
    // Neither row 1 nor the newly created category survived rollback
    expect(listPurchases()).toHaveLength(0);
    expect(db.select().from(categories).all()).toHaveLength(initialCatCount);
  });

  it("preserves round-trip export -> import -> export consistency for purchases and subscriptions (without importing charges)", async () => {
    const db = getDb();
    const allCats = db.select().from(categories).all();
    const catByName = new Map(allCats.map((c) => [c.name, c.id]));
    const now = new Date().toISOString();

    // Seed diverse purchases (CNY, USD, JPY, quotes, multiline, formula prefix)
    db.insert(purchases)
      .values([
        {
          name: "精品咖啡豆",
          amountCents: 6850,
          originalAmountCents: 6850,
          currency: "CNY",
          provider: "瑞幸",
          paymentMethod: "微信",
          categoryId: catByName.get("餐饮")!,
          purchaseDate: "2026-12-02",
          channel: "淘宝",
          note: '备注,含逗号\n还有"引号"',
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "=1+1",
          amountCents: 5000,
          originalAmountCents: 100000,
          currency: "JPY",
          provider: "Amazon JP",
          paymentMethod: "信用卡",
          categoryId: catByName.get("其他")!,
          purchaseDate: "2026-12-05",
          channel: "@SUM(1,1)",
          note: "+cmd",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Seed diverse subscriptions (monthly, custom interval, expired autoRenew=false, cancelled, trial)
    db.insert(subscriptions)
      .values([
        {
          name: "AI Pro",
          amountCents: 14500,
          originalAmountCents: 2000,
          currency: "USD",
          provider: "OpenAI",
          paymentMethod: "PayPal",
          billingCycle: "custom",
          intervalMonths: 2,
          startDate: "2026-01-10",
          nextBillingDate: "2026-12-10",
          billingAnchor: "2026-01-10",
          autoRenew: false,
          trialEndDate: "2026-01-17",
          status: "active",
          categoryId: catByName.get("AI 服务")!,
          note: "已到期测试",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "Cloud Trial",
          amountCents: 30000,
          originalAmountCents: 30000,
          currency: "CNY",
          provider: "AWS",
          paymentMethod: "信用卡",
          billingCycle: "quarterly",
          intervalMonths: 1,
          startDate: "2026-12-20",
          nextBillingDate: "2027-03-20",
          billingAnchor: "2026-12-20",
          autoRenew: true,
          trialEndDate: "2026-12-27",
          status: "active",
          categoryId: catByName.get("云服务")!,
          note: "试用中\n多行备注",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "旧视频",
          amountCents: 19800,
          originalAmountCents: 19800,
          currency: "CNY",
          provider: "",
          paymentMethod: "",
          billingCycle: "yearly",
          intervalMonths: 1,
          startDate: "2025-05-01",
          nextBillingDate: "2026-05-01",
          billingAnchor: "2025-05-01",
          autoRenew: true,
          trialEndDate: null,
          status: "cancelled",
          categoryId: catByName.get("娱乐")!,
          note: "已停用",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const exportedPurchasesCsv = await (
      await exportPurchasesApi(new Request("http://localhost/api/export/purchases"))
    ).text();
    const exportedSubscriptionsCsv = await (
      await exportSubscriptionsApi(new Request("http://localhost/api/export/subscriptions"))
    ).text();

    // Clear database tables before re-importing
    db.delete(charges).run();
    db.delete(subscriptions).run();
    db.delete(purchases).run();

    const pImport = await executeCsvImport({
      confirm: true,
      csvText: exportedPurchasesCsv,
    });
    expect(pImport).toMatchObject({
      ok: true,
      sourceType: "finance-purchases",
      targetType: "purchase",
      importedCount: 2,
    });

    const sImport = await executeCsvImport({
      confirm: true,
      csvText: exportedSubscriptionsCsv,
    });
    expect(sImport).toMatchObject({
      ok: true,
      sourceType: "finance-subscriptions",
      targetType: "subscription",
      importedCount: 3,
    });

    // Requirement 9: importing subscriptions does NOT directly import charge history rows
    expect(db.select().from(charges).all()).toHaveLength(0);

    // Export again and compare exact CSV output
    const reexportedPurchasesCsv = await (
      await exportPurchasesApi(new Request("http://localhost/api/export/purchases"))
    ).text();
    const reexportedSubscriptionsCsv = await (
      await exportSubscriptionsApi(new Request("http://localhost/api/export/subscriptions"))
    ).text();

    expect(reexportedPurchasesCsv).toBe(exportedPurchasesCsv);
    expect(reexportedSubscriptionsCsv).toBe(exportedSubscriptionsCsv);

    // Also verify syncCharges generates charges automatically when subscriptions are listed later
    const subList = listSubscriptions("2026-12-22");
    expect(subList.items).toHaveLength(3);
    expect(db.select().from(charges).all().length).toBeGreaterThan(0);

    // Suppress unused helper lint
    expect(formatPurchasesCsv([])).toBeTruthy();
    expect(formatSubscriptionsCsv([])).toBeTruthy();
  });

  it("maps weekly, quarterly, custom intervalMonths, and billingAnchor accurately from exported subscriptions CSV", async () => {
    const db = getDb();
    const allCats = db.select().from(categories).all();
    const catId = allCats[0]!.id;
    const now = new Date().toISOString();

    db.insert(subscriptions)
      .values([
        {
          name: "周付会员",
          amountCents: 1500,
          originalAmountCents: 1500,
          currency: "CNY",
          billingCycle: "weekly",
          intervalMonths: 1,
          startDate: "2026-12-01",
          nextBillingDate: "2026-12-29",
          billingAnchor: "2026-12-01",
          autoRenew: true,
          status: "active",
          categoryId: catId,
          note: "",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "季付云盘",
          amountCents: 6000,
          originalAmountCents: 6000,
          currency: "CNY",
          billingCycle: "quarterly",
          intervalMonths: 1,
          startDate: "2026-01-31",
          nextBillingDate: "2027-01-31",
          billingAnchor: "2026-01-31",
          autoRenew: true,
          status: "active",
          categoryId: catId,
          note: "",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "每4个月订阅",
          amountCents: 24000,
          originalAmountCents: 24000,
          currency: "CNY",
          billingCycle: "custom",
          intervalMonths: 4,
          startDate: "2026-01-05",
          nextBillingDate: "2027-01-20",
          billingAnchor: "2026-01-20",
          autoRenew: true,
          status: "active",
          categoryId: catId,
          note: "",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "月末锚点订阅",
          amountCents: 3000,
          originalAmountCents: 3000,
          currency: "CNY",
          billingCycle: "monthly",
          intervalMonths: 1,
          startDate: "2026-01-31",
          nextBillingDate: "2026-12-31",
          billingAnchor: "2026-01-31",
          autoRenew: true,
          status: "active",
          categoryId: catId,
          note: "",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const exportedCsv = await (
      await exportSubscriptionsApi(new Request("http://localhost/api/export/subscriptions"))
    ).text();

    db.delete(charges).run();
    db.delete(subscriptions).run();

    const preview = previewCsvImport({ csvText: exportedCsv });
    expect(preview.sourceType).toBe("finance-subscriptions");
    expect(preview.summary).toMatchObject({ totalRows: 4, readyCount: 4, errorCount: 0 });
    expect(preview.rows.map((r) => [r.name, r.billingCycle, r.intervalMonths])).toEqual([
      ["周付会员", "weekly", undefined],
      ["月末锚点订阅", "monthly", undefined],
      ["每4个月订阅", "custom", 4],
      ["季付云盘", "quarterly", undefined],
    ]);

    const res = await executeCsvImport({ confirm: true, csvText: exportedCsv });
    expect(res).toMatchObject({ ok: true, importedCount: 4, failedCount: 0 });
    expect(db.select().from(charges).all()).toHaveLength(0);

    const rows = db.select().from(subscriptions).all();
    const byName = new Map(rows.map((r) => [r.name, r]));

    expect(byName.get("周付会员")).toMatchObject({
      billingCycle: "weekly",
      intervalMonths: 1,
      billingAnchor: "2026-12-01",
    });
    expect(byName.get("季付云盘")).toMatchObject({
      billingCycle: "quarterly",
      intervalMonths: 1,
      billingAnchor: "2026-01-31",
    });
    expect(byName.get("每4个月订阅")).toMatchObject({
      billingCycle: "custom",
      intervalMonths: 4,
      billingAnchor: "2027-01-20",
      nextBillingDate: "2027-01-20",
    });
    expect(byName.get("月末锚点订阅")).toMatchObject({
      billingCycle: "monthly",
      intervalMonths: 1,
      billingAnchor: "2026-01-31",
    });

    // Verify preserved 31st-day billingAnchor clamps to Feb 28 then restores Mar 31
    const febItems = listSubscriptions("2027-02-05").items;
    expect(febItems.find((i) => i.name === "月末锚点订阅")?.nextBillingDate).toBe("2027-02-28");
    const marItems = listSubscriptions("2027-03-01").items;
    expect(marItems.find((i) => i.name === "月末锚点订阅")?.nextBillingDate).toBe("2027-03-31");
  });

  it("caps preview rows at 200 without rawCells, preserves full summary/errorRows, and formats foreign-currency refund text", async () => {
    const lines = ["名称,金额,日期,币种,原币金额,分类"];
    for (let i = 1; i <= 250; i += 1) {
      if (i === 240) {
        lines.push("超200行错误,10.00,2026-02-29,CNY,10.00,餐饮");
      } else if (i === 241) {
        lines.push("美元原币退款,72.00,2026-12-20,USD,-10.00,仅错误或退款分类");
      } else {
        lines.push(`商品${i},10.00,2026-12-20,CNY,10.00,餐饮`);
      }
    }
    const preview = previewCsvImport({
      csvText: lines.join("\n"),
      categoryActions: { 仅错误或退款分类: "create" },
    });

    expect(preview.rowsTruncated).toBe(true);
    expect(preview.previewRowLimit).toBe(200);
    expect(preview.rows).toHaveLength(200);
    expect("rawCells" in preview.rows[0]!).toBe(false);
    expect(preview.summary).toEqual({
      totalRows: 250,
      readyCount: 248,
      duplicateCount: 0,
      refundCount: 1,
      errorCount: 1,
    });
    expect(preview.errorRows).toEqual([
      { rowNumber: 240, reason: "请选择有效的购买日期（YYYY-MM-DD）" },
    ]);
    expect(preview.refundRows).toEqual([
      {
        rowNumber: 241,
        name: "美元原币退款",
        rawAmount: "USD -10.00",
        date: "2026-12-20",
        note: "",
      },
    ]);

    // Execute with skipErrorRows re-parses and imports all 248 valid rows beyond the 200-row preview cap
    const execRes = await executeCsvImport({
      confirm: true,
      csvText: lines.join("\n"),
      skipErrorRows: true,
    });
    expect(execRes).toMatchObject({ ok: true, importedCount: 248, skippedCount: 2 });
    expect(listPurchases()).toHaveLength(248);
  });

  it("truncates overly long display fields in preview and safely handles prototype-named categories", async () => {
    const longHeader = "表头".repeat(200);
    const longName = "名称".repeat(500);
    const longNote = "备注".repeat(600);
    const longCategory = "分类".repeat(200);

    const csvText = [
      `名称,金额,日期,分类,备注,${longHeader}`,
      `${longName},-15.00,2026-12-20,${longCategory},${longNote},额外列`,
      `正常商品,12.00,2026-12-20,toString,普通备注,x`,
      `构造测试,18.00,2026-12-20,constructor,普通备注,x`,
      `原型测试,20.00,2026-12-20,__proto__,普通备注,x`,
    ].join("\n");

    const preview = previewCsvImport({ csvText });
    expect(preview.headers[5].length).toBeLessThanOrEqual(200);
    expect(preview.sampleRows[0][0].length).toBeLessThanOrEqual(200);
    expect(preview.rows[0].name.length).toBeLessThanOrEqual(200);
    expect(preview.rows[0].note.length).toBeLessThanOrEqual(200);
    expect(preview.rows[0].rawCategory.length).toBeLessThanOrEqual(200);
    expect(preview.refundRows[0].name.length).toBeLessThanOrEqual(200);
    expect(preview.refundRows[0].note.length).toBeLessThanOrEqual(200);

    // Prototype keys (toString, constructor, __proto__) must fall back safely instead of crashing
    expect(preview.rows[1]).toMatchObject({
      status: "ready",
      rawCategory: "toString",
      resolvedCategoryName: "其他",
      categoryResolution: "fallback",
    });
    expect(preview.rows[2]).toMatchObject({
      status: "ready",
      rawCategory: "constructor",
      resolvedCategoryName: "其他",
      categoryResolution: "fallback",
    });
    expect(preview.rows[3]).toMatchObject({
      status: "ready",
      rawCategory: "__proto__",
      resolvedCategoryName: "其他",
      categoryResolution: "fallback",
    });
  });
});
