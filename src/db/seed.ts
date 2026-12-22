import { count } from "drizzle-orm";
import { getDb, getDbFilePath, ensurePresetCategories, runMigrations } from "./index";
import { categories, purchases, subscriptions } from "./schema";
import {
  calculateNextBillingDate,
  formatDateParts,
  getCurrentYearMonth,
  getDaysInMonth,
  getTodayDateString,
  shiftYearMonth,
} from "../lib/finance";

function addDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatDateParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function dateInOffsetMonth(baseMonth: string, offsetMonths: number, preferredDay: number, maxDate?: string): string {
  const targetMonth = shiftYearMonth(baseMonth, offsetMonths);
  const [y, m] = targetMonth.split("-").map(Number);
  const day = Math.min(preferredDay, getDaysInMonth(y, m));
  const candidate = formatDateParts(y, m, day);
  if (maxDate && candidate > maxDate) {
    return maxDate;
  }
  return candidate;
}

function main() {
  const shouldReset = process.argv.includes("--reset") || process.argv.includes("--force");
  const db = getDb();
  runMigrations(db);
  ensurePresetCategories(db);

  const [{ value: purchaseCount }] = db.select({ value: count() }).from(purchases).all();
  const [{ value: subCount }] = db.select({ value: count() }).from(subscriptions).all();

  if ((purchaseCount > 0 || subCount > 0) && !shouldReset) {
    console.log(
      `数据库已有 ${purchaseCount} 条购物记录和 ${subCount} 条订阅。如需清空并重新写入演示数据，请运行: npm run seed -- --reset`,
    );
    return;
  }

  if (shouldReset) {
    db.delete(purchases).run();
    db.delete(subscriptions).run();
  }

  const allCategories = db.select().from(categories).all();
  const categoryIdByName = new Map(allCategories.map((c) => [c.name, c.id]));
  const catId = (name: string): number => {
    const found = categoryIdByName.get(name) ?? categoryIdByName.get("其他");
    if (!found) {
      throw new Error(`Missing category: ${name}`);
    }
    return found;
  };

  const nowIso = new Date().toISOString();
  const today = getTodayDateString();
  const currentMonth = getCurrentYearMonth();

  const demoPurchases = [
    { name: "API 额度充值", amountCents: 7200, originalAmountCents: 1000, currency: "USD", provider: "OpenAI", paymentMethod: "信用卡", category: "AI 服务", monthOffset: 0, day: 1, channel: "官网/App", note: "" },
    { name: "对象存储流量包", amountCents: 3500, provider: "阿里云", paymentMethod: "支付宝", category: "云服务", monthOffset: 0, day: 1, channel: "官网/App", note: "" },
    // Current month (0)
    { name: "精品手冲咖啡豆 250g", amountCents: 6800, category: "餐饮", monthOffset: 0, day: 2, channel: "淘宝", note: "耶加雪菲日晒" },
    { name: "机械键盘 PBT 键帽", amountCents: 18900, category: "数码", monthOffset: 0, day: 5, channel: "京东", note: "更换办公键盘手感" },
    { name: "山姆超市日用品采购", amountCents: 32650, category: "日用", monthOffset: 0, day: 8, channel: "线下", note: "纸巾、洗衣液、牛奶" },
    { name: "地铁通勤月卡充值", amountCents: 15000, category: "交通", monthOffset: 0, day: 10, channel: "线下", note: "公共交通" },
    { name: "工作日午餐与晚餐聚会", amountCents: 24500, category: "餐饮", monthOffset: 0, day: 14, channel: "美团", note: "朋友小聚" },
    { name: "冬季摇粒绒卫衣", amountCents: 19900, category: "服饰", monthOffset: 0, day: 17, channel: "淘宝", note: "双十二补单" },

    // Recent 11 months for rich 12-month trend chart
    { name: "双十一蓝牙降噪耳机", amountCents: 79900, category: "数码", monthOffset: -1, day: 11, channel: "京东", note: "以旧换新后价格" },
    { name: "火锅聚餐", amountCents: 26800, category: "餐饮", monthOffset: -1, day: 19, channel: "美团", note: "" },
    { name: "洗衣凝珠与洗发水囤货", amountCents: 14200, category: "日用", monthOffset: -1, day: 22, channel: "拼多多", note: "" },

    { name: "秋季运动跑鞋", amountCents: 45900, category: "服饰", monthOffset: -2, day: 9, channel: "淘宝", note: "日常慢跑" },
    { name: "国庆短途高铁票", amountCents: 34800, category: "交通", monthOffset: -2, day: 2, channel: "官网/App", note: "往返" },
    { name: "Steam 秋季促销游戏", amountCents: 13800, category: "娱乐", monthOffset: -2, day: 25, channel: "官网/App", note: "独立游戏捆绑包" },

    { name: "中秋礼盒与水果", amountCents: 28800, category: "餐饮", monthOffset: -3, day: 15, channel: "线下", note: "家庭聚餐" },
    { name: "Type-C 氮化镓 65W 充电头", amountCents: 11900, category: "数码", monthOffset: -3, day: 21, channel: "京东", note: "出差便携" },

    { name: "电影票与爆米花", amountCents: 9800, category: "娱乐", monthOffset: -4, day: 12, channel: "美团", note: "周末观影" },
    { name: "防晒衣与 T 恤两件", amountCents: 21600, category: "服饰", monthOffset: -4, day: 18, channel: "淘宝", note: "" },
    { name: "网约车打车费", amountCents: 13400, category: "交通", monthOffset: -4, day: 26, channel: "官网/App", note: "加班夜归" },

    { name: "电动牙刷替换刷头", amountCents: 12900, category: "日用", monthOffset: -5, day: 7, channel: "京东", note: "半年装" },
    { name: "夏日轻食沙拉券", amountCents: 18500, category: "餐饮", monthOffset: -5, day: 19, channel: "美团", note: "" },

    { name: "618 显示器支架", amountCents: 23900, category: "数码", monthOffset: -6, day: 18, channel: "京东", note: "桌面改造" },
    { name: "家用扫把与垃圾袋", amountCents: 6900, category: "日用", monthOffset: -6, day: 24, channel: "拼多多", note: "" },

    { name: "演唱会周边与门票", amountCents: 58000, category: "娱乐", monthOffset: -7, day: 16, channel: "官网/App", note: "" },
    { name: "朋友生日礼物", amountCents: 22000, category: "其他", monthOffset: -7, day: 28, channel: "淘宝", note: "" },

    { name: "春季衬衫", amountCents: 17900, category: "服饰", monthOffset: -8, day: 10, channel: "淘宝", note: "" },
    { name: "咖啡外带卡", amountCents: 16000, category: "餐饮", monthOffset: -8, day: 20, channel: "线下", note: "" },

    { name: "共享单车季卡与公交", amountCents: 8800, category: "交通", monthOffset: -9, day: 6, channel: "官网/App", note: "" },
    { name: "桌面收纳盒", amountCents: 5400, category: "日用", monthOffset: -9, day: 14, channel: "拼多多", note: "" },

    { name: "机械鼠标微动维修配件", amountCents: 4500, category: "数码", monthOffset: -10, day: 11, channel: "淘宝", note: "" },
    { name: "新年家庭聚餐", amountCents: 42000, category: "餐饮", monthOffset: -10, day: 22, channel: "线下", note: "" },

    { name: "冬季保暖袜与家居服", amountCents: 14800, category: "服饰", monthOffset: -11, day: 13, channel: "淘宝", note: "" },
    { name: "书店购书两本", amountCents: 11200, category: "娱乐", monthOffset: -11, day: 27, channel: "线下", note: "技术与随笔" },
  ];

  db.insert(purchases)
    .values(
      demoPurchases.map((item) => ({
        name: item.name,
        originalAmountCents: item.originalAmountCents ?? item.amountCents,
        provider: item.provider ?? "",
        paymentMethod: item.paymentMethod ?? "",
        currency: item.currency ?? "CNY",
        amountCents: item.amountCents,
        categoryId: catId(item.category),
        purchaseDate: dateInOffsetMonth(currentMonth, item.monthOffset, item.day, today),
        channel: item.channel,
        note: item.note,
        createdAt: nowIso,
        updatedAt: nowIso,
      })),
    )
    .run();

  // Subscriptions: ensure at least two are due within 7 days of `today`
  const dueIn2Days = addDays(today, 2);
  const dueIn5Days = addDays(today, 5);
  const startForDue2 = dateInOffsetMonth(dueIn2Days.slice(0, 7), -12, Number(dueIn2Days.slice(8, 10)));
  const startForDue5 = dateInOffsetMonth(dueIn5Days.slice(0, 7), -12, Number(dueIn5Days.slice(8, 10)));
  const startMonthlyPast = dateInOffsetMonth(currentMonth, -8, 10);
  const startYearlyCurrentMonth = dateInOffsetMonth(currentMonth, -12, 15);
  const startYearlyHalfYear = dateInOffsetMonth(currentMonth, -6, 20);
  const startCancelled = dateInOffsetMonth(currentMonth, -10, 5);

  const demoSubscriptions = [
    {
      name: "GitHub Pro",
      provider: "GitHub",
      currency: "USD",
      originalAmountCents: 400,
      amountCents: 2900,
      paymentMethod: "PayPal",
      billingCycle: "monthly" as const,
      startDate: today,
      trialEndDate: dueIn5Days,
      status: "active" as const,
      category: "软件工具",
      note: "",
    },
    {
      name: "iCloud+ 200GB 云存储",
      provider: "Apple",
      amountCents: 2100,
      billingCycle: "monthly" as const,
      startDate: startForDue2,
      status: "active" as const,
      category: "云服务",
      note: "照片与设备自动备份",
    },
    {
      name: "Spotify / Apple Music 会员",
      amountCents: 1800,
      billingCycle: "monthly" as const,
      startDate: startForDue5,
      status: "active" as const,
      category: "娱乐",
      note: "日常通勤听歌",
    },
    {
      name: "ChatGPT / AI 效率会员",
      amountCents: 14500,
      billingCycle: "monthly" as const,
      startDate: startMonthlyPast,
      status: "active" as const,
      category: "AI 服务",
      provider: "OpenAI",
      currency: "USD",
      originalAmountCents: 2000,
      paymentMethod: "信用卡",
      note: "工作学习辅助",
    },
    {
      name: "京东 PLUS 会员",
      amountCents: 9900,
      billingCycle: "yearly" as const,
      startDate: startYearlyCurrentMonth,
      status: "active" as const,
      category: "日用",
      note: "免运费与生活权益",
    },
    {
      name: "个人域名与轻量云主机",
      amountCents: 36000,
      billingCycle: "yearly" as const,
      startDate: startYearlyHalfYear,
      status: "active" as const,
      category: "云服务",
      provider: "阿里云",
      autoRenew: false,
      note: "年付服务器续费",
    },
    {
      name: "视频网站 VIP（已退订）",
      amountCents: 2500,
      billingCycle: "monthly" as const,
      startDate: startCancelled,
      status: "cancelled" as const,
      category: "娱乐",
      note: "追完剧已取消续费",
    },
  ];

  db.insert(subscriptions)
    .values(
      demoSubscriptions.map((sub) => ({
        name: sub.name,
        provider: sub.provider ?? "",
        currency: sub.currency ?? "CNY",
        originalAmountCents: sub.originalAmountCents ?? sub.amountCents,
        paymentMethod: sub.paymentMethod ?? "",
        autoRenew: sub.autoRenew ?? true,
        trialEndDate: sub.trialEndDate ?? null,
        amountCents: sub.amountCents,
        billingCycle: sub.billingCycle,
        startDate: sub.startDate,
        nextBillingDate: sub.trialEndDate ? addDays(sub.trialEndDate, 1) : calculateNextBillingDate(sub.startDate, sub.billingCycle, today),
        status: sub.status,
        categoryId: catId(sub.category),
        note: sub.note,
        createdAt: nowIso,
        updatedAt: nowIso,
      })),
    )
    .run();

  console.log(
    `演示数据已写入 ${getDbFilePath()}：${demoPurchases.length} 条购物记录，${demoSubscriptions.length} 条订阅记录。`,
  );
}

main();
