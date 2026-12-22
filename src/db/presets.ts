export interface PresetCategory {
  name: string;
  color: string;
  sortOrder: number;
}

export const DEFAULT_FALLBACK_CATEGORY_NAME = "其他";

export const PRESET_CATEGORIES: PresetCategory[] = [
  { name: "餐饮", color: "#f97316", sortOrder: 1 },
  { name: "日用", color: "#0ea5e9", sortOrder: 2 },
  { name: "数码", color: "#6366f1", sortOrder: 3 },
  { name: "服饰", color: "#ec4899", sortOrder: 4 },
  { name: "交通", color: "#14b8a6", sortOrder: 5 },
  { name: "娱乐", color: "#8b5cf6", sortOrder: 6 },
  { name: "AI 服务", color: "#10b981", sortOrder: 7 },
  { name: "云服务", color: "#2563eb", sortOrder: 8 },
  { name: "软件工具", color: "#d97706", sortOrder: 9 },
  { name: "其他", color: "#64748b", sortOrder: 99 },
];

export const CATEGORY_COLOR_SWATCHES = [
  "#f97316",
  "#0ea5e9",
  "#6366f1",
  "#ec4899",
  "#14b8a6",
  "#8b5cf6",
  "#10b981",
  "#eab308",
  "#ef4444",
  "#64748b",
];

export const COMMON_CHANNELS = ["淘宝", "京东", "拼多多", "美团", "线下", "官网/App", "其他"];
