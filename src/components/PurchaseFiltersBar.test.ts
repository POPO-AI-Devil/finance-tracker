import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EMPTY_PURCHASE_FILTERS } from "@/lib/purchase-filter-request";
import type { CategoryWithUsage } from "@/lib/queries";
import { BatchToolbar } from "./BatchToolbar";
import { PaginationBar } from "./PaginationBar";
import {
  countActiveAdvancedPurchaseFilters,
  PurchaseFiltersBar,
} from "./PurchaseFiltersBar";
import { PurchaseFormModal } from "./PurchaseFormModal";

const SAMPLE_CATEGORIES: CategoryWithUsage[] = [
  {
    id: 1,
    name: "数码",
    color: "#3b82f6",
    isPreset: true,
    isProtected: false,
    sortOrder: 1,
    purchaseCount: 5,
    subscriptionCount: 1,
  },
  {
    id: 2,
    name: "餐饮",
    color: "#f97316",
    isPreset: true,
    isProtected: false,
    sortOrder: 2,
    purchaseCount: 8,
    subscriptionCount: 0,
  },
];

describe("PurchaseFiltersBar, PurchaseFormModal, BatchToolbar, and PaginationBar", () => {
  it("counts only advanced purchase filter fields", () => {
    expect(countActiveAdvancedPurchaseFilters(EMPTY_PURCHASE_FILTERS)).toBe(0);
    expect(
      countActiveAdvancedPurchaseFilters({
        ...EMPTY_PURCHASE_FILTERS,
        month: "2026-10",
        categoryId: "1",
        search: "键盘",
      }),
    ).toBe(0);
    expect(
      countActiveAdvancedPurchaseFilters({
        ...EMPTY_PURCHASE_FILTERS,
        provider: "京东",
        paymentMethod: "信用卡",
        minAmount: "100",
        startDate: "2026-10-01",
      }),
    ).toBe(4);
  });

  it("renders collapsed single-row toolbar by default and preserves quick search hook", () => {
    const html = renderToStaticMarkup(
      React.createElement(PurchaseFiltersBar, {
        filters: EMPTY_PURCHASE_FILTERS,
        categories: SAMPLE_CATEGORIES,
        availableMonths: ["2026-10", "2026-09"],
        providers: ["京东", "Apple"],
        paymentMethods: ["支付宝", "信用卡"],
        hasFilters: false,
        validationError: null,
        displaySummary: "显示 1–20 / 20 条",
        searchInputRef: { current: null },
        onImmediateChange: () => {},
        onDebouncedChange: () => {},
        onReset: () => {},
      }),
    );

    expect(html).toContain('data-quick-search="true"');
    expect(html).toContain('placeholder="搜索商品名称..."');
    expect(html).not.toContain("按 / 聚焦");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("更多筛选");
    expect(html).toContain("显示 1–20 / 20 条");
    expect(html).not.toContain('id="purchase-advanced-filters"');
  });

  it("auto-expands second row with active count badge when advanced filters are present", () => {
    const html = renderToStaticMarkup(
      React.createElement(PurchaseFiltersBar, {
        filters: {
          ...EMPTY_PURCHASE_FILTERS,
          provider: "Apple",
          minAmount: "50",
        },
        categories: SAMPLE_CATEGORIES,
        availableMonths: ["2026-10"],
        providers: ["Apple"],
        paymentMethods: ["信用卡"],
        hasFilters: true,
        validationError: null,
        searchInputRef: { current: null },
        onImmediateChange: () => {},
        onDebouncedChange: () => {},
        onReset: () => {},
      }),
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("更多筛选 (2)");
    expect(html).toContain('id="purchase-advanced-filters"');
    expect(html).toContain('id="filter-provider"');
    expect(html).toContain('id="filter-payment-method"');
    expect(html).toContain('id="filter-note"');
    expect(html).toContain('id="filter-min-amount"');
    expect(html).toContain('id="filter-start-date"');
    expect(html).toContain("重置筛选");
  });

  it("renders PurchaseFormModal inside 440px FloatingDrawer for create and edit modes", () => {
    const createHtml = renderToStaticMarkup(
      React.createElement(PurchaseFormModal, {
        open: true,
        editingId: null,
        form: {
          name: "",
          provider: "",
          paymentMethod: "",
          currency: "USD",
          originalAmount: "20.00",
          amountYuan: "145.00",
          categoryId: 1,
          purchaseDate: "2026-10-18",
          channel: "淘宝",
          note: "",
        },
        setForm: () => {},
        categories: SAMPLE_CATEGORIES,
        providers: ["OpenAI"],
        hasLatestPurchase: true,
        formError: null,
        formNotice: null,
        submitting: false,
        nameInputRef: { current: null },
        errorRef: { current: null },
        onCopyLastPurchase: () => {},
        onClose: () => {},
        onSubmit: () => {},
        portal: false,
      }),
    );

    expect(createHtml).toContain("width:440px");
    expect(createHtml).toContain("记一笔购物");
    expect(createHtml).toContain("复制上一笔");
    expect(createHtml).toContain("保存并继续");
    expect(createHtml).toContain("确认添加");
    expect(createHtml).toContain("原币金额（USD）");

    const editHtml = renderToStaticMarkup(
      React.createElement(PurchaseFormModal, {
        open: true,
        editingId: 42,
        form: {
          name: "机械键盘",
          provider: "PFU",
          paymentMethod: "信用卡",
          currency: "CNY",
          originalAmount: "",
          amountYuan: "1299.00",
          categoryId: 1,
          purchaseDate: "2026-10-18",
          channel: "京东",
          note: "办公升级",
        },
        setForm: () => {},
        categories: SAMPLE_CATEGORIES,
        providers: ["PFU"],
        hasLatestPurchase: true,
        formError: null,
        formNotice: null,
        submitting: false,
        closeDisabled: true,
        nameInputRef: { current: null },
        errorRef: { current: null },
        onCopyLastPurchase: () => {},
        onDelete: () => {},
        onClose: () => {},
        onSubmit: () => {},
        portal: false,
      }),
    );

    expect(editHtml).toContain("编辑购物记录");
    expect(editHtml).toContain("保存修改");
    expect(editHtml).toContain("删除");
    expect(editHtml).not.toContain("保存并继续");
    expect(editHtml).not.toContain("复制上一笔");
  });

  it("renders BatchToolbar only when items are selected and renders borderless PaginationBar", () => {
    const emptyBatch = renderToStaticMarkup(
      React.createElement(BatchToolbar, {
        selectedCount: 0,
        entityLabel: "购物记录",
        categories: SAMPLE_CATEGORIES,
        targetCategoryId: 1,
        onTargetCategoryChange: () => {},
        onUpdateCategory: () => {},
        onDelete: () => {},
        onClearSelection: () => {},
      }),
    );
    expect(emptyBatch).toBe("");

    const activeBatch = renderToStaticMarkup(
      React.createElement(BatchToolbar, {
        selectedCount: 3,
        entityLabel: "购物记录",
        categories: SAMPLE_CATEGORIES,
        targetCategoryId: 2,
        onTargetCategoryChange: () => {},
        onUpdateCategory: () => {},
        onDelete: () => {},
        onClearSelection: () => {},
      }),
    );
    expect(activeBatch).toContain("bg-[var(--lp-accent-soft)]");
    expect(activeBatch).toContain("已选 3 项购物记录");
    expect(activeBatch).toContain("批量修改分类");
    expect(activeBatch).toContain("批量删除");

    const pagination = renderToStaticMarkup(
      React.createElement(PaginationBar, {
        page: 2,
        pageSize: 50,
        totalCount: 128,
        totalPages: 3,
        onPageChange: () => {},
        onPageSizeChange: () => {},
      }),
    );
    expect(pagination).toContain("51");
    expect(pagination).toContain("100");
    expect(pagination).toContain("128");
    expect(pagination).toContain('aria-current="page"');
    expect(pagination).not.toContain("border-slate-200");
  });
});
