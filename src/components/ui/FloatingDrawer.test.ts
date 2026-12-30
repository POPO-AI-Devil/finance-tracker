import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FloatingDrawer, resolveDrawerWidth } from "./FloatingDrawer";

describe("FloatingDrawer", () => {
  it("resolves default, numeric, clamped, and CSS string widths", () => {
    expect(resolveDrawerWidth()).toBe("420px");
    expect(resolveDrawerWidth(480)).toBe("480px");
    expect(resolveDrawerWidth(180)).toBe("280px");
    expect(resolveDrawerWidth("32rem")).toBe("32rem");
    expect(resolveDrawerWidth("   ")).toBe("420px");
  });

  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        FloatingDrawer,
        {
          open: false,
          onClose: () => {},
          title: "测试抽屉",
          portal: false,
        },
        React.createElement("p", null, "内容"),
      ),
    );
    expect(html).toBe("");
  });

  it("safely returns empty markup during SSR when portal is enabled", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        FloatingDrawer,
        {
          open: true,
          onClose: () => {},
          title: "SSR 抽屉",
          portal: true,
        },
        React.createElement("p", null, "客户端挂载后渲染"),
      ),
    );
    expect(html).toBe("");
  });

  it("renders accessible floating dialog structure with header, body, footer, and width", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        FloatingDrawer,
        {
          open: true,
          onClose: () => {},
          title: "快速记一笔",
          subtitle: "整数分精确入库",
          headerExtra: React.createElement("span", null, "CNY"),
          footer: React.createElement("button", { type: "button" }, "确认添加"),
          width: 460,
          closeDisabled: true,
          closeLabel: "关闭录入抽屉",
          ariaLabelledBy: "custom-drawer-title",
          portal: false,
        },
        React.createElement("div", null, "表单主体"),
      ),
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="custom-drawer-title"');
    expect(html).toContain('id="custom-drawer-title"');
    expect(html).toContain("快速记一笔");
    expect(html).toContain("整数分精确入库");
    expect(html).toContain("CNY");
    expect(html).toContain("表单主体");
    expect(html).toContain("确认添加");
    expect(html).toContain("width:460px");
    expect(html).toContain("max-width:calc(100vw - 24px)");
    expect(html).toContain('aria-label="关闭录入抽屉"');
    expect(html).toContain("disabled");
  });
});
