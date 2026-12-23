# finance-tracker 系统架构说明

![系统架构示意图](./architecture.svg)

---

## 1. 系统定位与架构总览

`finance-tracker` 是一款面向单用户自托管部署的个人记账与周期订阅管理工具，涵盖日常购物记录、周期性订阅扣款追踪、续费日历、月度/自定义区间统计看板、月度预算管理、年度汇总分析、CSV 导入导出、本地/JSON 备份恢复及多渠道到期提醒推送。

系统的核心设计原则如下：

1. **本地优先与单容器自治**：运行期仅依赖单个 Node.js 进程与本地 SQLite 文件（默认 `./data/finance.db`，容器内 `/app/data/finance.db`），无需外部数据库、消息队列或缓存中间件。
2. **整数“分”精确记账**：所有人民币实付金额（`amountCents`）、原币金额（`originalAmountCents`）、预算（`budgets.amountCents`）均以整数分（`integer`）存储与计算，杜绝浮点数精度漂移；外币采用手动填写实付人民币口径，无在线汇率查询依赖。
3. **写前保护与事务一致**：关键高危写操作（JSON 全量恢复、SQLite 快照恢复、CSV 批量导入）均在执行前自动生成一致性快照，并通过 SQLite 事务与文件互斥锁（`.lock.sqlite`）保证原子性或自动回滚。
4. **默认内网隔离与纵深防御**：Docker 默认仅绑定 `127.0.0.1:3000`，所有状态变更接口统一经过同源校验与分级体大小限制，外部通知出口经过 DNS 解析校验与固定 IP 连接以防御 SSRF 与重绑定攻击。

---

## 2. 技术栈与分层职责

### 2.1 核心技术栈

| 维度 | 选型与版本（依据 `package.json`） | 说明 |
| --- | --- | --- |
| 应用框架 | **Next.js `16.5.3`**（App Router + Standalone） / **React `19.3.1`** / **TypeScript `^5`** | 服务端渲染页面与 REST Route Handlers 同进程托管，支持 `NEXT_STANDALONE=1` 产出自包含镜像产物 |
| 样式与可视化 | **Tailwind CSS `4.3.3`**（`@tailwindcss/turbopack`） / **Recharts `^3.11.3`** / **Lucide React `^1.94.0`** | 浅色极简界面、响应式柱状图/饼图及图标系统 |
| 存储与 ORM | **SQLite**（`better-sqlite3 ^13.2.0`） / **Drizzle ORM `^0.45.4`** / `drizzle-kit ^0.31.11` | 同步 C++ 原生驱动零网络延迟；TypeScript Schema 驱动与 `drizzle/*.sql` 增量迁移 |
| 编码与推送 | **iconv-lite `^0.7.3`** / **Nodemailer `^10.6.10`** | 支持 UTF-8 / GBK CSV 解码及隐式 TLS / STARTTLS SMTP 邮件发送 |
| 质量保障 | **ESLint `^9`**（`eslint-config-next 16.5.3`） / **Vitest `^5.1.2`** / **Node.js `24`** | 单元测试与静态检查由 GitHub Actions 自动验证 |

### 2.2 分层职责与关键目录

| 分层 | 核心职责 | 关键目录 / 文件 |
| --- | --- | --- |
| **表现层** | App Router SSR 首屏数据注水、桌面侧栏导航、Recharts 图表、URL 查询状态同步、快捷键（`N` / `Shift+N` / `/` / `?` / `Esc`）与表单弹窗 | `src/app/**/page.tsx`、`src/app/layout.tsx`、`src/components/*Client.tsx`、`src/components/AppShell.tsx`、`src/components/KeyboardShortcuts.tsx`、`src/components/import/*` |
| **安全边界层** | 全站 HTTP 安全响应头与 CSP、`API no-store`、写接口同源校验与分级请求体限流、上传文件扩展名/MIME/魔数/深度校验 | `next.config.ts`、`src/lib/request-guard.ts`、`src/lib/file-validation.ts`、`src/lib/fs-security.ts` |
| **接口层（API）** | 29 个路由文件共 39 个 HTTP 端点，覆盖探活、看板、年报、购物/订阅/分类/预算 CRUD 与批量操作、CSV/JSON 导入导出、备份快照及通知管理 | `src/app/api/**/route.ts` |
| **领域逻辑层** | 整数分算术与周期推算、日期区间聚合与预算双口径、查询与筛选协调、CSV 解析/映射/导出、在线热备与校验、通知调度与防 SSRF 出口 | `src/lib/finance.ts`、`stats.ts`、`budgets.ts`、`queries.ts`、`batch.ts`、`validation.ts`、`csv.ts`、`backup.ts`、`quick-entry.ts`、`shortcuts.ts`、`purchase-filter-request.ts`、`subscription-filters.ts`、`src/lib/import/*`、`src/lib/notify/*` |
| **持久层** | SQLite 连接单例、启动自动迁移、预置分类初始化、订阅扣款惰性生成回填 | `src/db/schema.ts`、`src/db/index.ts`、`src/db/migrate.ts`、`src/db/charges.ts`、`src/db/presets.ts`、`src/db/seed.ts`、`drizzle/*.sql` |
| **后台调度层** | Node.js 运行时常驻任务（自动跳过构建与测试环境）：每小时巡检每日自动快照、每分钟触发定时订阅提醒与启动漏发补发 | `src/instrumentation.ts`、`src/lib/backup.ts`、`src/lib/notify/scheduler.ts` |
| **运维与 CI** | 多阶段精简 Docker 构建、非 root 运行、127.0.0.1 绑定、命名卷挂载、GitHub Actions 代码检查与容器端到端验证 | `Dockerfile`、`docker-compose.yml`、`.github/workflows/ci.yml` |

### 2.3 页面路由与 API 端点清单

#### 页面路由（6 个 `src/app/**/page.tsx`）

- `/`：统计看板（`DashboardClient`），支持本月/上月/今年/去年/最近 12 个月及自定义日期区间、同环比、双口径预算进度、服务商 Top 10 与 7 天内提醒。
- `/annual`：年度汇总（`AnnualClient`），支持按年查看全年总支出与同比、12 个月柱状图、分类/服务商排名与 Top 10 单笔购物。
- `/purchases`：购物记录（`PurchasesClient`），支持多维筛选与 URL 同步、服务端分页（默认 50 条，可选 20/50/100/200）、快速录入（复制上一笔 / 保存并继续）与批量操作。
- `/subscriptions`：订阅管理（`SubscriptionsClient`），支持月/年/周/季/自定义周期、试用截止日、关闭自动续费（到期不续）、扣款历史逐笔编辑与批量操作。
- `/calendar`：续费日历（纯服务端 SSR 组件），按月渲染每日应扣款项（区分已付、待确认、预计）。
- `/settings`：分类与设置（`SettingsClient`），集中管理消费分类、月度默认/覆盖预算、SQLite 快照与 JSON 备份恢复、CSV 导入导出及通知渠道配置与日志。

#### API 路由全览（29 个路由文件 / 39 个 HTTP 端点）

| 模块 | 路由路径 | 支持方法 | 写保护与体限制 |
| --- | --- | --- | --- |
| 探活与统计 | `/api/health` | `GET` | 只读（验证 `categories` 可查询） |
| | `/api/dashboard` | `GET` | 只读（按预设或区间 SQL 聚合） |
| | `/api/annual` | `GET` | 只读（按年份 SQL 聚合） |
| 分类与预算 | `/api/categories` | `GET`、`POST` | `POST` 经 `guardWriteRequest` + 16 KB |
| | `/api/categories/[id]` | `DELETE` | 同源校验（不强制 JSON 体）；关联记录自动归入「其他」 |
| | `/api/budgets` | `GET`、`PUT` | `PUT` 经 `guardWriteRequest` + 16 KB（支持单条与批量） |
| | `/api/budgets/[id]` | `DELETE` | 同源校验（不强制 JSON 体） |
| 购物记录 | `/api/purchases` | `GET`、`POST` | `POST` 经 `guardWriteRequest` + 16 KB |
| | `/api/purchases/[id]` | `PATCH`、`DELETE` | `PATCH` 16 KB；`DELETE` 同源校验 |
| | `/api/purchases/batch/preview`、`/api/purchases/batch` | `POST` | `guardWriteRequest` + 64 KB（最多 500 条 ID） |
| 订阅与扣款 | `/api/subscriptions` | `GET`、`POST` | `POST` 经 `guardWriteRequest` + 16 KB |
| | `/api/subscriptions/[id]` | `PATCH`、`DELETE` | `PATCH` 16 KB；`DELETE` 同源校验 |
| | `/api/subscriptions/[id]/charges` | `GET`、`PATCH` | `PATCH` 经 `guardWriteRequest` + 16 KB |
| | `/api/subscriptions/batch/preview`、`/api/subscriptions/batch` | `POST` | `guardWriteRequest` + 64 KB（最多 500 条 ID） |
| 导入与导出 | `/api/export/purchases`、`/api/export/subscriptions` | `GET` | 只读（UTF-8 BOM CSV，公式注入中和） |
| | `/api/export/json` | `GET` | 只读（JSON v2，过滤敏感凭据） |
| | `/api/import/csv/preview`、`/api/import/csv` | `POST` | `guardWriteRequest` + 默认 10 MB（`CSV_IMPORT_MAX_MB`） |
| 备份与恢复 | `/api/backups` | `GET`、`POST` | `POST` 经 `guardWriteRequest` + 16 KB |
| | `/api/backups/[filename]` | `GET` | `O_RDONLY \| O_NOFOLLOW` + SQLite 魔数流式下载 |
| | `/api/backups/[filename]/restore` | `POST` | `guardWriteRequest` + 16 KB + `confirm: true` |
| | `/api/backups/restore/preview`、`/api/backups/restore` | `POST` | `guardWriteRequest` + 默认 50 MB（`BACKUP_JSON_MAX_MB` 上限 100 MB） |
| 提醒推送 | `/api/notify/settings` | `GET`、`PUT`、`PATCH` | `PUT`/`PATCH` 经 `guardWriteRequest` + 16 KB；响应不回传明文秘钥 |
| | `/api/notify/test` | `POST` | `guardWriteRequest` + 16 KB + 每分钟 10 次内存限流 |
| | `/api/notify/logs` | `GET` | 只读（默认最近 20 条，上限 100 条） |

---

## 3. 数据模型与存储架构

### 3.1 核心 ER 模型（7 张表）

```mermaid
erDiagram
    categories ||--o{ purchases : "分类关联"
    categories ||--o{ subscriptions : "分类关联"
    categories ||--o{ budgets : "分类预算级联删除"
    subscriptions ||--o{ subscription_charges : "扣款明细级联删除"
    subscriptions ||--o{ notification_log : "提醒日志软关联"

    categories {
        integer id PK
        text name UK
        text color
        integer is_preset
        integer sort_order
        text created_at
    }
    purchases {
        integer id PK
        text name
        text provider
        text payment_method
        text currency
        integer original_amount_cents
        integer amount_cents
        integer category_id FK
        text purchase_date
        text channel
        text note
        text created_at
        text updated_at
    }
    subscriptions {
        integer id PK
        text name
        text provider
        text payment_method
        text currency
        integer original_amount_cents
        integer amount_cents
        integer auto_renew
        text trial_end_date
        text billing_cycle
        integer interval_months
        text billing_anchor
        text generated_through
        text start_date
        text next_billing_date
        text status
        integer category_id FK
        text note
        text created_at
        text updated_at
    }
    subscription_charges {
        integer id PK
        integer subscription_id FK
        text due_date
        text status
        text currency
        integer original_amount_cents
        integer amount_cents
        text paid_at
        text note
        text created_at
        text updated_at
    }
    budgets {
        integer id PK
        text budget_key UK
        integer category_id FK
        text month
        integer amount_cents
        text created_at
        text updated_at
    }
    settings {
        text key PK
        text value
        text updated_at
    }
    notification_log {
        integer id PK
        integer subscription_id
        text subscription_name
        text event_type
        text due_date
        integer lead_days
        text channel
        text status
        text error_message
        text sent_at
    }
```

### 3.2 关键约束与迁移演进（`drizzle/0000` ~ `0006`）

数据库每次通过 `getDb()` 首次连接或执行 `npm run db:migrate`（容器启动时为 `node migrate.js`）时自动启用 `PRAGMA foreign_keys = ON` 与 `busy_timeout = 5000` 并顺序运行 Drizzle 迁移：

| 迁移文件 | 演进内容与关键约束 |
| --- | --- |
| `0000_handy_stellaris.sql` | 初始建表：`categories`（`name` 唯一）、`purchases`、`subscriptions` 及基础日期/分类/状态索引 |
| `0001_payment_details.sql` | 为购物与订阅增加多币种与支付详情（`provider`、`payment_method`、`currency`、`original_amount_cents`），订阅增加 `auto_renew` 与 `trial_end_date`；回填人民币原币列；非空库补充「AI 服务」「云服务」「软件工具」预置分类 |
| `0002_subscription_charges.sql` | 新建 `subscription_charges`（`subscription_id` 级联删除、`(subscription_id, due_date)` 唯一索引）；订阅新增 `interval_months`、`generated_through` 游标并将旧数据置为 `""` 以触发迁移事务历史回填 |
| `0003_billing_anchor.sql` | 订阅新增 `billing_anchor` 锚点日期，支持短月月末钳位后在后续长月恢复原扣款日 |
| `0004_notify_settings_and_log.sql` | 新建 `settings` 键值表与 `notification_log`；创建部分唯一索引 `idx_notification_log_dedup`（`WHERE status = 'sent' AND subscription_id IS NOT NULL`），保障跨重启不重复推送 |
| `0005_budgets_and_indexes.sql` | 新建 `budgets`（`budget_key` 唯一键格式 `total:default` / `total:YYYY-MM` / `category:<id>:YYYY-MM`，`category_id` 级联删除）及区间统计复合索引 |
| `0006_purchases_filter_indexes.sql` | 为购物列表服务端分页与筛选增加 `category_id+purchase_date`、`provider+purchase_date`、`payment_method+purchase_date`、`amount_cents` 复合索引 |

### 3.3 本地数据目录与文件布局

默认位于 `./data/`（容器内为命名卷 `/app/data/`），由 `src/lib/fs-security.ts` 与 `src/lib/notify/secrets.ts` 严格约束权限：

| 文件 / 目录 | 权限 | 用途说明 |
| --- | --- | --- |
| 数据根目录（如 `./data`）及 `backups/` | `0o700` | 仅宿主运行用户可读写进入 |
| `finance.db`（含 `-wal` / `-shm` / `-journal`） | `0o600` | SQLite 主库及日志伴随文件 |
| `backups/finance-backup-YYYYMMDD-HHMMSS-mmm.db` | `0o600` | `sqlite.backup()` 生成的在线快照，默认保留最近 14 份（`BACKUP_KEEP`） |
| `backups/.lock.sqlite` | `0o600` | 基于 SQLite `BEGIN EXCLUSIVE` 的跨进程备份与恢复互斥锁（默认超时 30s） |
| `<db文件名>.notify-key` | `0o600` | 32 字节随机 AES-256-GCM 主密钥；刻意置于 SQLite 库外，避免下载快照泄露明文凭据 |
| `<db文件名>.notify.sqlite-lock/` | `0o700`/`0o600` | 通知调度读取、外发与写入 `notification_log` 期间的独立进程锁，避免阻塞账务写入 |

---

## 4. 核心业务流程

### 4.1 订阅扣款惰性生成与统计/预算口径

系统不依赖定时器实时记账，而是在访问看板、年报、订阅列表、续费日历或单条订阅扣款接口时，通过 `syncCharges(db, today)` 在 `immediate` 事务内基于游标 `generated_through` 惰性生成截至当日的待确认扣款记录；未来日期则实时推算为预计扣款，实现“历史可逐笔改价/跳过、未来随规则动态预测”的双轨模型。

```mermaid
flowchart TD
    A["访问看板 / 订阅 / 日历 / 年报"] --> B{"订阅 generatedThrough 状态"}
    B -- "为空字符串 (旧库升级 / JSON v1 导入)" --> C["missingChargeDates 按 startDate 回填至今天/取消前最后编辑日"]
    C --> D["批量写入 subscription_charges (status=paid, 备注=迁移回填)"]
    B -- "为 NULL 或小于今天" --> E["dueDates 计算待生成应扣日 (跳过试用期与到期不续日之后)"]
    E --> F["批量写入 subscription_charges (status=pending)"]
    D --> G["推进游标 generatedThrough = today"]
    F --> G
    B -- "已同步至今天" --> H["直接进入区间聚合"]
    G --> H
    H --> I["SQL 聚合 purchases 与区间内 paid/pending 扣款"]
    I --> J{"区间结束日 > today?"}
    J -- "是" --> K["collectEstimatedChargesInRange 推算未来预计扣款 (剔除已记录 skipped/paid/pending)"]
    J -- "否" --> L["汇总总支出、同环比与双口径预算"]
    K --> L
    L --> M["预算双口径: 已付 (购物 + paid) vs 含预计 (+ pending + estimated)"]
```

- **统计与预算关键规则**（`src/lib/finance.ts`、`src/lib/budgets.ts`、`src/lib/stats.ts`）：
  - `trialEndDate` 当天仍免费，试用期内及紧邻试用结束的扣费事件不计入应付，试用期订阅在「在用订阅每月合计」中按 `0` 计算。
  - 关闭 `autoRenew` 后，`nextBillingDate` 视作到期日，仅统计严格早于到期日的扣款，到期日当天及之后不计费。
  - 月度预算支持「每月默认（`month = NULL`）」与「指定月份覆盖（`month = YYYY-MM`）」，覆盖值优先于默认值；用量超过 `80%`（严格整数判别 `used * 5 > budget * 4`）触发黄色预警，超过 `100%` 触发红色超支提示，已结束区间日均可用显示 `—`。

### 4.2 CSV 导入与 JSON / SQLite 备份恢复

高风险导入与恢复链路均采用“前置文件与载荷校验 → 预览确认 → 锁内前置热备 → 原子事务替换/回滚”的安全模式：

```mermaid
sequenceDiagram
    actor User as 用户浏览器
    participant Guard as 安全校验层
    participant Engine as 导入与备份引擎
    participant Lock as 排他锁 .lock.sqlite
    participant DB as SQLite 主库与快照

    User->>Guard: POST 预览请求 (/import/csv/preview 或 /backups/restore/preview)
    Guard->>Engine: 校验同源、体大小、扩展名、MIME、魔数、NUL 与嵌套深度
    Engine-->>User: 返回前 200 行预览、重复行提示或变更条数
    User->>Guard: POST 执行请求 (显式携带 confirm=true)
    Guard->>Engine: 复验载荷与字段白名单
    Engine->>Lock: 获取跨进程排他锁 (默认 30s 超时)
    Lock->>DB: createSnapshotInternal 生成前置快照 + integrity_check
    alt CSV 导入或 JSON v2 恢复
        Engine->>DB: 单事务写入或全量替换并映射分类 ID
        Note right of Engine: 任意校验或写入失败自动回滚事务，前置快照保留
    else SQLite 快照恢复
        Engine->>DB: source.backup 覆盖主库 + runMigrations + integrity_check/FK 校验
        Note right of Engine: 恢复后校验失败时自动使用前置快照回滚
    end
    Lock-->>User: 释放锁并返回导入统计与前置快照信息
```

### 4.3 后台定时任务与提醒推送

`src/instrumentation.ts` 仅在真实 Node.js 运行时（跳过 `phase-production-build` 与 `test`/`VITEST`）启动两项后台调度：
1. **每日自动快照**（`startAutoBackupScheduler`）：启动时执行一次 `ensureDailySnapshot()` 检查（若无有效快照或距上次超过 24 小时则立即创建并按 `BACKUP_KEEP` 清理旧快照），随后每 1 小时轮询一次。
2. **订阅到期与试用提醒**（`startNotificationScheduler`）：启动时立即执行一次补发检查，之后每 60 秒运行 `runScheduledNotifyTick()`，按服务器 `TZ` 时区与配置 `sendTime`（默认 `09:00`）触发提醒计算与发送：

```mermaid
flowchart LR
    A["60s 定时器 / 启动补发"] --> B["getDateTimePartsInTz 按 TZ 获取当前日期与时间"]
    B --> C["calculateDueReminders: 仅扫描 active 且 autoRenew=true 订阅"]
    C --> D["多档 leadDays 已过取最近一档 · 试用与紧邻首扣合并"]
    D --> E["过滤 notification_log 已成功发送的 dedupKey"]
    E --> F["同次检查按渠道合并消息体"]
    F --> G["network-guard: DNS 解析校验 + 固定 IP 连接"]
    G --> H["ntfy (HTTPS) / Telegram / SMTP (TLS/STARTTLS)"]
    H -- "成功" --> I["事务写入 notification_log (status=sent) 防重复"]
    H -- "失败" --> J["脱敏密钥后记入 status=failed, 下轮重试"]
```

---

## 5. 安全架构

系统在未内置用户登录态的前提下，默认面向本机单用户与受控反代场景构建了五层纵深防线：

1. **浏览器安全响应头（`next.config.ts`）**：所有页面下发 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`、`Permissions-Policy` 禁用摄像头/麦克风/定位，并启用严格 CSP（`object-src 'none'`、`base-uri 'self'`、`frame-ancestors 'none'`）；所有 `/api/*` 强制 `Cache-Control: no-store`。
2. **写接口同源与体大小限制（`src/lib/request-guard.ts`）**：全站写路由（`POST`/`PUT`/`PATCH`/`DELETE`）校验 `Sec-Fetch-Site`（仅放行 `same-origin` 与 `none`）、`Origin` 与 `Host` 一致性（不信任 `X-Forwarded-Host`，反代需显式配置 `ALLOWED_ORIGINS`）及 `Content-Type: application/json`；按接口分级限制流式读取字节上限（普通 `16 KB`、批量 `64 KB`、CSV 默认 `10 MB`、JSON 备份默认 `50 MB` 且 `BACKUP_JSON_MAX_MB` 最大钳位至 `100 MB`）。
3. **文件与输入防注入（`file-validation.ts`、`import/*`、`backup.ts`、`csv.ts`）**：
   - 上传文件校验 `.csv`/`.json` 扩展名、MIME 白名单，拒绝含 NUL 字节、UTF-16/32 BOM、可执行文件/压缩包/图片/SQLite 魔数及过高控制字符比例的伪装文件；
   - CSV 解析限制最多 `64` 列、单单元格 `4,096` 字符、默认 `20,000` 行，导出时以单引号中和电子表格公式注入（CWE-1236）；
   - JSON 恢复拒绝未知键及 `__proto__`/`constructor`/`prototype` 原型污染键，限制最大嵌套深度 `16` 与单表记录上限，且 `settings` 仅允许白名单非敏感配置键并禁止覆盖未固定主机/地址的环境变量凭据。
4. **外发通知 SSRF 防护与凭据加密（`src/lib/notify/`）**：
   - 凭据使用 AES-256-GCM 按字段 AAD 加密存库，密钥存放在独立于数据库的 `0o600` 文件 `<db>.notify-key`，接口仅返回「已设置 / 未设置 / 无法解密」状态；
   - `network-guard.ts` 拒绝云元数据（如 `169.254.169.254`、`100.100.100.200`、`fd00:ec2::254`、`metadata.google.internal`）、链路本地、非标准八/十六进制 IP 与 HTTP 重定向，通过 `pinnedFetch` / `createPinnedSmtpGetSocket` 将连接直接固定到已校验 IP，防止 DNS 重绑定（TOCTOU），并限制响应体不超过 `16 KB`、超时 `10s`、测试推送每分钟 `10` 次。
5. **本地文件系统与错误脱敏（`fs-security.ts`、`db/index.ts`）**：数据与快照目录强制 `0o700`、数据/密钥文件强制 `0o600`；快照校验与下载使用 `O_RDONLY | O_NOFOLLOW` 并校验 `"SQLite format 3\0"` 文件头；工作目录外的数据库路径以 `.../<上级目录>/<文件名>` 脱敏展示，500 响应仅输出通用提示而隐藏底层错误栈，日志及报错自动擦除 Token、Basic/Bearer 头及 Base64 SMTP 凭据。

---

## 6. 部署与 CI 架构

### 6.1 本地运行与容器部署对比

| 维度 | 本地开发 / 生产运行 | Docker Compose 部署（`Dockerfile` + `docker-compose.yml`） |
| --- | --- | --- |
| 运行方式 | `npm run dev` 或 `npm run build && npm start` | 多阶段构建（`node:24-bookworm-slim`），编译期设置 `NEXT_STANDALONE=1` |
| 构建与镜像裁剪 | 直接使用本地 `node_modules` | `builder` 阶段使用 `esbuild` 打包 `migrate.ts`/`seed.ts` 共享原生驱动，并清理非当前架构的 `better-sqlite3` 预编译文件；`runner` 阶段不含 `python3`/`make`/`g++` 编译链 |
| 进程与权限 | 当前操作系统用户 | 非 root 用户 `USER node` 启动：`node migrate.js && exec node server.js` |
| 网络与存储 | 默认监听 `localhost:3000`，数据存于 `./data/finance.db` | 强制绑定宿主机 `127.0.0.1:3000:3000`，数据持久化于命名卷 `finance-data:/app/data`，内置 `/api/health` 健康检查（30s 间隔） |
| 时区与环境变量 | 跟随系统或命令行传入 | 容器默认 `TZ=Asia/Shanghai`，支持 `.env` 配置 `TZ`、`ALLOWED_ORIGINS`、`BACKUP_KEEP`、`BACKUP_ENABLED`、`NOTIFY_*` |

### 6.2 GitHub Actions CI 双 Job 流水线（`.github/workflows/ci.yml`）

在推送至 `main` 分支或提交 Pull Request 时自动触发（带 `concurrency` 取消旧运行，最小权限 `contents: read`）：

1. **`check` Job**：基于 Node.js 24 执行 `npm ci` → `npm run lint` → `npm test`（Vitest 全量测试）→ `npm run build`（以临时路径作为 `FINANCE_DB_PATH` 验证生产构建）。
2. **`docker` Job**：执行 `docker compose build` 与 `docker compose up -d` 启动服务，随后完成六项端到端验证：
   - 轮询 `http://127.0.0.1:3000/api/health` 返回 `200` 且 `{ ok: true }`；
   - 通过 `POST /api/purchases` 写入记录并 `docker compose restart app`，验证容器重启后数据持久保留；
   - 检查端口绑定仅暴露于 `127.0.0.1:3000`；
   - 验证默认 `TZ=Asia/Shanghai` 与覆盖 `TZ=Asia/Tokyo` 均在容器及统计接口生效；
   - 校验运行时容器不含 `python3`/`make`/`g++`/`gcc`，且 `better-sqlite3` 仅保留匹配当前架构的 Linux ELF 二进制；
   - 输出镜像体积并最终通过 `docker compose down -v` 清理测试环境。
