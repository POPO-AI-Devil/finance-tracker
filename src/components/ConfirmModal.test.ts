import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmModal } from "./ConfirmModal";

describe("ConfirmModal", () => {
  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmModal, {
        open: false,
        title: "删除记录",
        description: "确定删除吗？",
        onConfirm: () => {},
        onCancel: () => {},
        portal: false,
      }),
    );
    expect(html).toBe("");
  });

  it("safely returns empty markup during SSR when portal is enabled", () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmModal, {
        open: true,
        title: "删除记录",
        description: "确定删除吗？",
        onConfirm: () => {},
        onCancel: () => {},
        portal: true,
      }),
    );
    expect(html).toBe("");
  });

  it("renders z-[60] accessible modal above FloatingDrawer (z-50) with loading state", () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmModal, {
        open: true,
        title: "删除订阅记录",
        description: "确定删除「ChatGPT Plus」及全部扣款历史吗？",
        confirmLabel: "永久删除",
        cancelLabel: "返回",
        loading: false,
        onConfirm: () => {},
        onCancel: () => {},
        portal: false,
      }),
    );

    expect(html).toContain("z-[60]");
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("aria-labelledby=");
    expect(html).toContain("删除订阅记录");
    expect(html).toContain("ChatGPT Plus");
    expect(html).toContain("永久删除");
    expect(html).toContain("返回");

    const loadingHtml = renderToStaticMarkup(
      React.createElement(ConfirmModal, {
        open: true,
        title: "删除订阅记录",
        description: "处理中测试",
        loading: true,
        onConfirm: () => {},
        onCancel: () => {},
        portal: false,
      }),
    );
    expect(loadingHtml).toContain("处理中...");
    expect(loadingHtml).toContain("disabled");
  });
});
