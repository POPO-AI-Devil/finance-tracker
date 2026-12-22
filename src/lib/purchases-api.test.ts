import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DELETE as deleteCategory } from "@/app/api/categories/[id]/route";
import { POST as createCategory } from "@/app/api/categories/route";
import { GET as getDashboard } from "@/app/api/dashboard/route";
import { GET as listPurchases, POST as createPurchase } from "@/app/api/purchases/route";
import { PATCH as patchPurchase } from "@/app/api/purchases/[id]/route";
import { getDb } from "@/db";
import { categories } from "@/db/schema";

const dir = mkdtempSync(join(tmpdir(), "finance-purchases-api-"));
const purchasesUrl = "http://localhost/api/purchases";

beforeAll(() => {
  vi.stubEnv("FINANCE_DB_PATH", join(dir, "test.db"));
});

afterAll(() => {
  globalThis.__financeSqlite?.close();
  delete globalThis.__financeDb;
  delete globalThis.__financeSqlite;
  delete globalThis.__financeDbPath;
  delete globalThis.__financeDbInitialized;
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("purchases and categories strict validation API tests", () => {
  it("reports hasAnyRecords=false on an empty database and true after adding a purchase", async () => {
    const emptyRes = await getDashboard(new Request("http://localhost/api/dashboard?month=2026-12"));
    expect(emptyRes.status).toBe(200);
    expect((await emptyRes.json()).hasAnyRecords).toBe(false);
  });

  it("returns 400 on PATCH when categoryId is boolean/non-integer or note/channel is non-string, preserving stored values", async () => {
    const db = getDb();
    const cats = db.select().from(categories).all();
    expect(cats.length).toBeGreaterThanOrEqual(2);
    const secondCat = cats[1];

    const createRes = await createPurchase(
      new Request(purchasesUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "机械键盘",
          amountCents: 29900,
          categoryId: secondCat.id,
          purchaseDate: "2026-12-20",
          channel: "京东",
          note: "原始备注不能被清空",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const { purchase } = await createRes.json();

    for (const badBody of [
      { categoryId: true },
      { categoryId: false },
      { categoryId: "1" },
      { categoryId: [1] },
      { categoryId: null },
      { note: 123 },
      { note: null },
      { note: false },
      { note: { text: "oops" } },
      { channel: 456 },
      { channel: null },
    ]) {
      const patchRes = await patchPurchase(
        new Request(`${purchasesUrl}/${purchase.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(badBody),
        }),
        { params: Promise.resolve({ id: String(purchase.id) }) },
      );
      expect(patchRes.status).toBe(400);
    }

    // Verify stored purchase remained untouched
    const listRes = await listPurchases(new Request(purchasesUrl));
    expect(listRes.status).toBe(200);
    const listPayload = await listRes.json();
    expect(listPayload.purchases).toContainEqual(
      expect.objectContaining({
        id: purchase.id,
        categoryId: secondCat.id,
        channel: "京东",
        note: "原始备注不能被清空",
      }),
    );

    // Valid PATCH still succeeds
    const okPatchRes = await patchPurchase(
      new Request(`${purchasesUrl}/${purchase.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "更新后备注" }),
      }),
      { params: Promise.resolve({ id: String(purchase.id) }) },
    );
    expect(okPatchRes.status).toBe(200);
    expect((await okPatchRes.json()).purchase).toMatchObject({
      id: purchase.id,
      categoryId: secondCat.id,
      channel: "京东",
      note: "更新后备注",
    });
  });

  it("returns 400 when creating a category with an invalid color instead of falling back silently", async () => {
    for (const badColor of ["red", "#fff", "#zzzzzz", "", null, 123, true]) {
      const res = await createCategory(
        new Request("http://localhost/api/categories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "新分类测试", color: badColor }),
        }),
      );
      expect(res.status).toBe(400);
    }

    const okRes = await createCategory(
      new Request("http://localhost/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "自定义学习", color: "#2563eb" }),
      }),
    );
    expect(okRes.status).toBe(201);
    expect((await okRes.json()).category.color).toBe("#2563eb");

    const nonEmptyRes = await getDashboard(new Request("http://localhost/api/dashboard?month=2026-12"));
    expect(nonEmptyRes.status).toBe(200);
    expect((await nonEmptyRes.json()).hasAnyRecords).toBe(true);
  });

  it("guards category POST and DELETE against cross-site (403), non-JSON (415), and oversized bodies (413)", async () => {
    expect((await createCategory(
      new Request("http://127.0.0.1:3000/api/categories", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "跨站分类" }),
      }),
    )).status).toBe(403);

    expect((await createCategory(
      new Request("http://127.0.0.1:3000/api/categories", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "text/plain",
        },
        body: JSON.stringify({ name: "纯文本分类" }),
      }),
    )).status).toBe(415);

    expect((await createCategory(
      new Request("http://127.0.0.1:3000/api/categories", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "x".repeat(17 * 1024) }),
      }),
    )).status).toBe(413);

    const createdRes = await createCategory(
      new Request("http://127.0.0.1:3000/api/categories", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "待删防护分类" }),
      }),
    );
    expect(createdRes.status).toBe(201);
    const { category } = await createdRes.json();

    expect((await deleteCategory(
      new Request(`http://127.0.0.1:3000/api/categories/${category.id}`, {
        method: "DELETE",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
        },
      }),
      { params: Promise.resolve({ id: String(category.id) }) },
    )).status).toBe(403);

    expect((await deleteCategory(
      new Request(`http://127.0.0.1:3000/api/categories/${category.id}`, {
        method: "DELETE",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "http://127.0.0.1:3000",
          "Sec-Fetch-Site": "same-origin",
        },
      }),
      { params: Promise.resolve({ id: String(category.id) }) },
    )).status).toBe(200);
  });
});
