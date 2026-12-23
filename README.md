# finance-tracker

[![CI](https://github.com/POPO-AI-Devil/finance-tracker/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/POPO-AI-Devil/finance-tracker/actions/workflows/ci.yml)

单用户、本地离线运行的个人记账工具（第一版 · 电脑 Web 端），支持购物记录、周期订阅管理、月度支出统计看板与 CSV 导出。

> **架构与设计文档**：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — 包含[系统架构示意图](./docs/architecture.svg)、分层职责、核心模块设计、7 表 ER 数据模型、业务流程、安全防线以及容器与 CI 架构说明。

## 功能概览

- **统计看板（首页 `/`）**：按月份查看当月总支出（购物记录 + 当月应扣订阅）、分类占比饼图、购物 vs 订阅占比、近 12 个月支出趋势柱状图，以及 7 天内订阅提醒。
- **购物记录（`/purchases`）**：支持增删改查（名称、金额、分类、日期、购买渠道、备注），支持按月份、分类筛选及按商品名称搜索，支持导出 CSV。
- **订阅管理（`/subscriptions`）**：支持增删改查（名称、金额、周期月付/年付、开始日期、下次扣费日、状态在用/已取消、分类、备注）；自动按周期推算下次扣费日；顶部汇总「在用订阅每月合计」（年付折算成月）；高亮 7 天内扣费、试用结束或到期的订阅；支持导出 CSV。
- **分类与设置（`/settings`）**：支持新增与删除消费分类（预置：餐饮、日用、数码、服饰、交通、娱乐、AI 服务、云服务、软件工具、其他）；删除已使用的分类时，关联记录会自动归入「其他」；提供全量 CSV 导出与本地数据库信息。

## 记账字段与统计口径

购物和订阅共用以下字段，CSV 同时导出人民币金额和原币金额。

| API 字段 | 说明 |
| --- | --- |
| `provider` | 服务商或厂家，可选，最多 60 个字符。可自由输入或选取两类记录的历史值。列表和 CSV 接口支持 `?provider=OpenAI` 精确筛选。 |
| `paymentMethod` | 支付方式，可选，最多 60 个字符。可选支付宝、微信、信用卡、借记卡、PayPal、Apple Pay、其他，也可自行输入。 |
| `currency` | 默认 CNY，也支持 USD、EUR、HKD、JPY、GBP、SGD、AUD、CAD、TWD、KRW。 |
| `amountCents` | 实付人民币分，必填。外币交易手动填写人民币金额，无汇率查询。所有统计只使用此列。 |
| `originalAmountCents` | 原币金额乘 100 的整数，JPY、KRW 仅允许整数单位（原币分为 100 的倍数），其余币种最多两位小数。外币必填，也可传十进制 `originalAmount`。人民币记录自动取 `amountCents`。 |

金额输入可使用标准千分位（如 `1,234.56`），`1,23` 等错误分组会被拒绝。PATCH 省略字段会保留原值。清空服务商、支付方式请传空字符串，清空试用截止日请传 null 或空字符串。切换至另一外币时须提交对应的原币金额。

看板按所选月份合并购物和应付订阅，列出合计最高的 10 家服务商，未填写的记录仍计入总额。服务商名称去除首尾空白后区分大小写。

订阅的 `trialEndDate` 为可选试用截止日（YYYY-MM-DD），不能早于开始日。截止日当天仍免费，期间的计划扣费不计入应付，待试用和试用中的月均费用按零计算。7 天提醒按试用截止日显示「试用即将结束」。如首次收费在试用结束次日，请把下次扣费日设为该日。

`autoRenew` 默认为 true。关闭后，指定的下次扣费日作为到期日，到期不续。按开始日和周期统计严格早于到期日的收费，到期日当天及之后都不再计费。过期后移出在用合计。若到期日早于或等于试用截止日，优先提醒到期不续。

升级时运行 `npm run db:migrate`，也可由应用首次访问数据库时自动执行。Drizzle 记录已执行的迁移，可重复运行。旧记录按 CNY 回填原币金额，原分类关联不变，同名分类保留原有设置。

## 技术栈与选型说明

- **框架**：Next.js 16（App Router）+ TypeScript + Tailwind CSS v4
- **数据库与 ORM**：SQLite（`better-sqlite3`）+ **Drizzle ORM**（`drizzle-orm` / `drizzle-kit`）
  - *选择 Drizzle 的原因*：本项目为单机本机部署，Drizzle 无 Rust Query Engine 二进制依赖、冷启动极快、与 Next.js App Router + `better-sqlite3` 配合无 client 生成与打包摩擦，且以纯 TypeScript Schema 管理整数“分”列与迁移脚本（`./drizzle/`）。
- **图表**：Recharts
- **单元测试**：Vitest

## 安装与启动

环境要求：Node.js 20+（推荐 Node 22/24），npm 10+。

```bash
# 1. 安装依赖
npm install

# 2. 初始化数据库并执行迁移（会创建 ./data/finance.db 与预置分类）
npm run db:migrate

# 3. （可选）写入演示数据
npm run seed
# 如需清空并重新写入演示数据：
# npm run seed -- --reset

# 4. 启动开发服务器（默认 http://localhost:3000）
npm run dev
```

生产模式运行：

```bash
npm run build
npm start
```

## 用 Docker Compose 部署

安装带 Compose v2 的 Docker，在项目根目录执行以下命令。镜像使用 Node 24 Debian slim，支持 Linux x64 和 arm64。只有镜像构建时设置 `NEXT_STANDALONE=1`，本地 `npm run dev` 和默认的 `npm run build`、`npm start` 用法不变。

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f app
```

打开 http://127.0.0.1:3000，健康检查地址为 http://127.0.0.1:3000/api/health。默认端口映射 `127.0.0.1:3000:3000` 仅允许本机访问。应用没有内置鉴权，外部访问前必须自行添加鉴权或配置带鉴权的反向代理，保护账目导出和写入接口。如果反向代理改写了 `Host`（系统默认不信任 `X-Forwarded-Host`），请在代理中保留原始 `Host`，或在服务环境变量中配置逗号分隔的 `ALLOWED_ORIGINS`（如 `https://money.example.com`）。

容器默认使用 `Asia/Shanghai` 时区计算当天日期和统计月份。可在项目根目录的 `.env` 中设置 `TZ=Asia/Tokyo` 等时区，或在终端导出 `TZ` 环境变量，再运行 `docker compose up -d` 使配置生效。

每次启动先迁移数据库并初始化预置分类。数据库位于命名卷 `finance-data` 中的 `/app/data/finance.db`，与宿主机的 `./data` 相互独立。如需覆盖 `FINANCE_DB_PATH`，请在服务的 `environment` 中设置，路径应留在挂载目录内。

- 停止服务用 `docker compose stop`，再次启动用 `docker compose start`。
- `docker compose down` 移除容器并保留数据卷。**不要加 `-v`，它会删除数据卷。**
- 默认不导入演示数据。服务启动后可运行 `docker compose exec app node seed.js`。已有购物或订阅记录时会跳过导入。

### 备份和恢复

在 macOS 或 Linux 终端执行。先停止写入，再将整个数据目录归档到项目外。请妥善保管含个人账目的备份。

```bash
backup="$HOME/finance-$(date +%Y%m%d-%H%M%S).tar"
docker compose stop app &&
  docker compose run --rm -T app tar -C /app/data -cf - . > "$backup" &&
  tar -tf "$backup" &&
  echo "$backup"
docker compose start app
```

恢复时使用新的 Compose 项目名创建空卷，避免旧库的 SQLite 日志影响恢复。原项目及数据卷会保留。请使用可信的备份，替换下方文件路径，并在同一终端执行。

```bash
backup="$HOME/finance-20261222-120000.tar"
restored="finance-restore-$(date +%Y%m%d-%H%M%S)"
echo "$restored"
tar -tf "$backup" &&
  docker compose -p "$restored" build app &&
  docker compose -p "$restored" run --rm -T app sh -ec '
    cd /app/data
    test -z "$(ls -A)"
    tar -xf -
    test -s finance.db
  ' < "$backup" &&
  docker compose stop app &&
  docker compose -p "$restored" up -d
```

记下输出的项目名。确认账目无误后，在项目根目录的 `.env` 中将 `COMPOSE_PROJECT_NAME` 设为该名称，后续命令即可继续使用恢复后的卷。在此之前，管理恢复后的服务需加上 `-p "$restored"`，例如 `docker compose -p "$restored" logs app`。若自定义了数据库文件名，请同步修改上面的 `test -s finance.db`。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器 |
| `npm run build` | 生成 Next.js 生产构建 |
| `npm start` | 启动生产服务器 |
| `npm run lint` | 运行 ESLint 检查 |
| `npm test` | 运行 Vitest 核心计算与 CSV 单元测试 |
| `npm run db:generate` | 根据 `src/db/schema.ts` 生成 Drizzle 迁移 SQL |
| `npm run db:migrate` | 执行数据库迁移并初始化预置分类 |
| `npm run seed` | 写入演示数据（支持 `--reset` 重置） |

## 数据文件位置与备份

- **数据文件路径**：`./data/finance.db`（已在 `.gitignore` 中通过 `*.db` 忽略，不会误提交到 Git；首次访问应用或运行 `npm run db:migrate` 时会自动创建）。
- **迁移脚本位置**：`./drizzle/`
- **备份方式**：
  1. **完整数据库备份**（推荐）：停止应用后，直接复制 `./data/finance.db` 到安全目录或云盘即可；也可以在运行期间使用 SQLite 官方备份命令：
     ```bash
     sqlite3 ./data/finance.db ".backup './finance-backup-$(date +%Y%m%d).db'"
     ```
  2. **恢复数据库**：停止应用，将备份文件覆盖回 `./data/finance.db` 后重新启动。
  3. **表格导出备份**：可在「购物记录」「订阅管理」或「分类与设置」页面分别导出 UTF-8（含 BOM）格式的 CSV 文件，用 Excel 或 Numbers 打开。

## 备份与恢复

系统内置 SQLite 在线快照与全量 JSON 备份恢复功能，可在「分类与设置」（`/settings`）页面的「备份与恢复」区域直接操作。

- **SQLite 在线快照**：
  - 点击「立即备份」（`POST /api/backups`）或由服务端自动触发，通过 `better-sqlite3` 的在线备份 API（`db.backup`）生成带时间戳的一致性快照，存放在数据目录下的 `backups/` 子目录中（本机默认 `./data/backups/`）。
  - 快照生成后会自动执行 `PRAGMA integrity_check` 并比对 `categories`、`purchases`、`subscriptions` 三张主要表的行数，确认无误后才会落盘。
  - 在「已有快照」列表中可查看每份快照的时间、文件大小与校验状态，并点击下载（`GET /api/backups/<filename>`）。
- **自动快照与保留策略**：
  - 服务端启动后（`src/instrumentation.ts`，仅在 Node.js 运行时生效，不会在 `next build` 或测试环境触发）每 24 小时自动创建一次快照；若启动时距上次有效快照超过 24 小时（或尚无快照），会立即补做一次。
  - 环境变量 `BACKUP_KEEP` 控制保留最近 N 份快照，默认 `14`。
  - 环境变量 `BACKUP_ENABLED=false` 可关闭自动快照。
- **Docker Compose 部署中的数据卷位置**：
  - 容器内 `FINANCE_DB_PATH` 默认指向 `/app/data/finance.db`，因此自动与手动生成的快照均存放在命名数据卷 `finance-data` 下的 `/app/data/backups/` 目录中。容器重启或执行 `docker compose down`（不带 `-v`）后快照仍保存在数据卷内。
  - 如需调整保留份数或关闭自动快照，可在 `docker-compose.yml` 的 `environment` 中配置 `BACKUP_KEEP` 或 `BACKUP_ENABLED`。
- **JSON 全量导出与事务级恢复**：
  - 点击「导出 JSON 全量数据」（`GET /api/export/json`）可导出带 `schemaVersion: 1` 的全量分类、购物记录和订阅数据。
  - 「从 JSON 恢复」会先校验文件大小（最大 10 MB）、`schemaVersion` 与数据字段，并预览即将导入和将被替换的记录数（`POST /api/backups/restore/preview`）；若 `schemaVersion` 不匹配会直接拒绝导入。
  - 用户确认后（`POST /api/backups/restore` 需显式携带 `confirm: true`），系统会先自动生成一份当前数据库的 SQLite 快照，再在单个事务内替换全部分类、购物与订阅数据并保持分类映射一致。

## CI

项目通过 GitHub Actions（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)）在向 `main` 分支推送代码以及所有 Pull Request 时自动运行检查（同一分支或 PR 有新提交时取消未完成的旧运行，工作流仅申请 `contents: read` 权限）：

- **`check`**：使用与 `Dockerfile` 一致的 Node.js 24（开启 npm 缓存），依次执行 `npm ci`、`npm run lint`、`npm test` 与 `npm run build`（构建时通过 `FINANCE_DB_PATH` 指向临时 SQLite 文件）。
- **`docker`**：执行 `docker compose build` 与 `docker compose up -d`，轮询 `/api/health` 直到返回 200；随后验证容器重启后通过 API 写入的记录仍持久保留、端口仅绑定在 `127.0.0.1:3000`、默认与覆写 `TZ` 时区在容器内生效、运行镜像不含编译工具且携带 Linux `better-sqlite3` 二进制，输出 `docker image inspect` 中的镜像大小，并执行 `docker compose down -v` 清理容器与数据卷。

## License

本项目采用 [MIT 许可证](./LICENSE)。

### 订阅扣款历史与续费日历

- 首次升级时，从开始日到升级当天按当前金额、币种和周期回填，标为「已付」，备注「迁移回填」。**这些历史金额和付款时间是估算值**，旧库没有取消时间，已取消项目以最后更新时间作为回填上限。迁移可重复执行。
- 打开看板、订阅列表或续费日历时，系统补齐截至当天的待确认扣款。试用截止日仍免费，到期不续日不扣款。改价和取消保留已有记录，恢复订阅不补收停用期间的费用。删除订阅会同时删除其扣款历史。
- 在「订阅管理 → 查看扣款历史」中修改币种、原币金额、实付人民币和状态，逐笔保存。看板和日历按应扣日归月，合计包含已付、待确认和未来预计，跳过不计入。日历中悬停可查看单笔金额。
- 在用订阅月均合计用于预测。周付按每年 52 次除以 12，季付、年付和自定义周期分别除以 3、12 和指定月数（1–1200），逐项四舍五入到分。遇短月使用月末，后续月份恢复原扣款日。

### 完整恢复与 JSON v2（取代上文的 v1 和 10 MB 限制）

- 完整备份优先使用「分类与设置 → 立即备份」。在快照列表点「恢复」并二次确认后，系统在备份锁内先保留当前库的快照，再用选定的 SQLite 快照替换整个数据库。恢复后自动迁移并检查完整性和外键，失败时从恢复前快照回滚。
- JSON v2 包含扣款记录、每项订阅的生成游标、周期锚点、预算设置（`budgets`）以及 `settings` 中的非敏感通知配置；加密凭据、`.notify-key` 与 `notification_log` 不会写入 JSON 备份，从 JSON 恢复后需重新填写通知凭据。旧版不含 `budgets` 字段的 v2 文件恢复时按无预算处理。缺少扣款数组或生成游标会拒绝导入。导入旧版 v1 时按升级旧库的规则估算并回填，预览中可核对扣款条数。仅支持 v1 的旧版程序不能读取 v2。
- JSON 恢复请求默认上限为 50 MB（含请求封装），通过环境变量 `BACKUP_JSON_MAX_MB` 调整。导出超过该上限时，设置页会提示使用快照。
- 旧库中人民币记录的原币金额可能为 0。JSON 恢复按实付人民币金额规范化人民币原币金额，例如原币 0 分、实付 100 分会恢复为原币 100 分；直接升级会保留原表中的 0。若需保留原始字段，请使用 SQLite 快照。

## 提醒推送

在「设置 → 提醒推送」填写渠道，点「发送测试消息」验证当前输入，再勾选启用并点「保存推送设置」。默认所有渠道关闭。页面显示最近 20 条记录，失败时可查看原因。测试消息也会记录，不占用正式提醒次数。

- **ntfy（推荐手机推送）** 在手机安装 ntfy，选择服务器（默认 `https://ntfy.sh`）并订阅一个足够长的随机 Topic。在设置中填写相同的服务器根地址和 Topic。需要认证时填写访问 Token。公开服务器上知道 Topic 的人可能读到订阅名和金额，建议使用受访问控制的私有主题或自建服务。
- **Telegram Bot** 在 Telegram 中通过 @BotFather 的 `/newbot` 创建机器人，复制 Bot Token，向新机器人发送 `/start`。在可信环境调用 Telegram Bot API 的 `getUpdates`，将返回消息中的 `message.chat.id` 填入 Chat ID。群聊要先加入机器人并向它发送命令，保留群 ID 的负号。
- **邮件（SMTP）** 填写邮箱服务商的 SMTP 主机、端口、用户名、密码或应用专用授权码、发件人及收件人。465 使用隐式 TLS，默认 587 会在服务器支持时使用 STARTTLS。多个收件人用英文逗号分隔。

保持 Node.js 服务常驻，页面关闭后仍会推送。按服务器 `TZ`（如 `Asia/Shanghai`）每天默认 09:00 检查，默认提前 3 天。可填 `7,3,1` 分三次提醒，0 表示当天。试用截止日仍免费，可单独关闭试用提醒。已取消或到期不续的订阅会跳过。

同次检查按渠道合并，按订阅、应扣日或试用截止日、提前天数和渠道记录成功项。启动时会补发日期未过的遗漏项，多档已过时只发最近一档。失败项可在下次检查时重试。远端已接收但本地尚未写入成功记录时若进程中断，重启可能重发。

也可通过以下环境变量覆盖对应字段，修改后重启。布尔值用 `true` 或 `false`。使用 Docker 时将变量传入容器。

| 范围 | 环境变量 |
| --- | --- |
| 调度 | `NOTIFY_ENABLED=false` 暂停自动发送，仍可测试。规则为 `NOTIFY_LEAD_DAYS`、`NOTIFY_SEND_TIME`、`NOTIFY_TRIAL_ENABLED` |
| ntfy | `NOTIFY_NTFY_ENABLED`、`NOTIFY_NTFY_URL`、`NOTIFY_NTFY_TOPIC`、`NOTIFY_NTFY_TOKEN` |
| Telegram | `NOTIFY_TELEGRAM_ENABLED`、`NOTIFY_TELEGRAM_BOT_TOKEN`、`NOTIFY_TELEGRAM_CHAT_ID` |
| 邮件 | `NOTIFY_EMAIL_ENABLED`、`NOTIFY_SMTP_HOST`、`NOTIFY_SMTP_PORT`、`NOTIFY_SMTP_USER`、`NOTIFY_SMTP_PASS`、`NOTIFY_SMTP_FROM`、`NOTIFY_SMTP_TO` |
| 安全与网络 | `NOTIFY_ALLOW_PRIVATE_NETWORKS`（`true`/`false`；未配置时若 `ALLOWED_ORIGINS` 非空默认 `false`，否则默认 `true`，控制是否放行私网/环回；云元数据与链路本地地址始终拦截）、`NOTIFY_ALLOWED_HOSTS`（逗号分隔主机名/IP 白名单，关闭私网放行时仍允许，受硬拦截约束）、`NOTIFY_NTFY_ALLOW_HTTP`（公网非白名单 ntfy 默认强制 `https://`，设为 `true` 时允许 `http://`）、`NOTIFY_SMTP_ALLOW_INSECURE`（587 端口非本机 SMTP 默认强制 `requireTLS: true`，设为 `true` 时允许关闭以兼容测试中继） |

页面保存的 Token 和密码加密存入 SQLite，接口只返回设置状态。密钥在数据库旁的 `<数据库文件名>.notify-key`，请单独妥善备份，迁移时一起保留，丢失后需要重新填写凭据。更换 ntfy 地址或 SMTP 主机、端口时请重新输入或清除原凭据。通过环境变量提供凭据时建议同时固定对应服务器地址和端口。

## 预算管理、统计增强与年度汇总

- **月度预算与覆盖设置**：在「分类与设置」（`/settings#budgets`）可配置月度总预算及各分类月度预算（单位：人民币分存储，界面按元输入）。支持两种生效方式：每月沿用同一默认值，或为指定月份设置覆盖值（单月覆盖优先于默认值）。
- **看板双口径预算进度**：看板展示本月/本期预算、已用、剩余与日均可用（剩余预算 ÷ 剩余天数，已结束区间显示「—」，超支时日均可用归零），并将已用金额拆分为**已付**（购物 + 已付订阅）与**含预计**（+ 待确认与预计订阅）两种口径分别显示进度条；分类占比列表同步展示各分类预算进度。用量超过 80% 显示黄色预警，超过 100% 显示红色超支提示。
- **自定义时间范围与同环比**：看板支持本月、上月、今年、去年、最近 12 个月及任意起止日期，并在 SQLite 层按日期范围直接聚合并配合复合索引查询。总支出、各分类、购物与订阅均显示环比（对齐月区间或上一等长天数区间）和同比（去年同期）；基数为 0 时显示「—」，当期月份未结束时标注「未完整月份」。
- **年度汇总页（`/annual`）**：选择年份后展示全年总支出与同比、全年购物支出、订阅全年实付合计（仅统计 `paid` 扣款）、12 个月柱状图、分类排名、服务商排名，以及单笔实付金额最高的 10 笔购物记录。

## 导入 CSV

可在「分类与设置」（`/settings`）页面的「导入 CSV 数据」区域分三步完成导入：**上传 CSV → 预览和列映射 → 确认导入**。

- **支持来源**：
  - **本工具导出文件**：自动识别本工具导出的购物 CSV 与订阅 CSV 表头及字段（支持导出后往返再导入）。导入订阅 CSV 时仅写入订阅本身，不导入扣款历史（扣款记录后续由系统自动生成）。
  - **通用 CSV**：支持手动将任意列映射到系统字段（名称、金额、日期、分类、渠道、服务商、币种、原币金额、实付人民币、支付方式、备注）。
  - **后续计划**：支付宝、微信账单等第三方平台专用格式暂不在本阶段支持范围内，规划于后续版本补充适配。
- **编码与格式解析**：自动检测并支持 UTF-8（含 BOM）与 GBK 编码（也可手动切换编码重试）；支持带引号字段、转义引号（`""`）以及字段内换行。金额支持千分位分组、`¥` / `￥` / `$` 货币符号与负数；负数金额默认视为退款并在预览中单独列出提示，默认跳过不导入。
- **校验、分类与重复处理**：逐行复用核心校验规则，预览阶段展示前 200 行明细、全量状态统计（可导入、有错误、疑似重复、退款跳过）及完整错误行列表与原因。未匹配到已有分类名称时，可选择新建分类或归入「其他」。同一天、同金额、同名称的已有记录标记为疑似重复并默认跳过，支持按行勾选或全选强制导入。
- **事务与安全限制**：导入接口通过 `request-guard` 校验请求来源与 `Content-Type: application/json`，请求体大小默认上限为 10 MB（`CSV_IMPORT_MAX_MB`）、单文件数据行数默认上限为 20,000 行（`CSV_IMPORT_MAX_ROWS`），均可通过环境变量调整；正式导入时服务端重新解析校验文件，写入前自动创建一份 SQLite 备份快照并在单个数据库事务内提交，任意一行写入失败即整体回滚并展示成功、跳过及失败明细。

## 快速录入、快捷键、批量操作与列表分页

- **购物快速录入**：新增购物表单打开时自动聚焦「商品名称」；支持「复制上一笔」（带出上一笔的分类、渠道、服务商、币种、支付方式，日期默认今天）以及「保存并继续」（保存后保持弹窗打开，仅清空名称、金额和备注并将焦点移回名称输入框）。
- **全局快捷键**：焦点不在文本输入/选择控件且无弹窗打开时，按 `N` 新建购物记录、按 `Shift+N` 新建订阅、按 `/` 聚焦列表搜索框、按 `?`（或点击侧栏「快捷键帮助」）打开快捷键说明；弹窗打开时按 `Esc` 关闭弹窗。
- **批量操作**：购物与订阅列表支持多选批量修改分类和批量删除；执行前会调用 `/api/{purchases,subscriptions}/batch/preview` 预览受影响条数与金额（订阅删除同时统计关联扣款历史数），批量删除须勾选二次确认并显式携带 `confirm: true`，后端在单个 SQLite 事务内原子提交，所有新写接口均接入 `src/lib/request-guard.ts` 校验同源与 JSON Content-Type。
- **筛选 URL 同步与服务端分页**：购物（新增备注关键字、支付方式、金额区间、任意起止日期）与订阅（新增名称搜索、分类、「已过期」状态）的所有筛选条件均同步至 URL query string，支持刷新及浏览器前进后退恢复；购物列表默认每页 50 条（支持 20/50/100/200 切换），筛选与跨页合计金额均在服务端由 SQL 完成并配复合索引迁移，CSV 导出仍返回筛选条件下的完整全集。

## 安全与文件限制说明

- **写接口与请求体限制**：全站状态变更接口（`POST`/`PATCH`/`PUT`/`DELETE`）统一校验同源来源（`Sec-Fetch-Site`、`Origin`/`Host`、`ALLOWED_ORIGINS`）及 `Content-Type: application/json`（`DELETE` 除外），并按接口分级限制 JSON 请求体大小（普通接口 `16 KB`、批量操作 `64 KB`、CSV 导入默认 `10 MB`、JSON 备份恢复默认 `50 MB` 且 `BACKUP_JSON_MAX_MB` 最大钳位至 `100 MB`）。
- **上传与文件格式校验**：
  - **CSV 导入**：前端与后端同时校验 `.csv` 扩展名、MIME / Data URL 白名单（`text/csv`、`application/csv`、`application/vnd.ms-excel`、`text/plain`），严格拒绝含 NUL 字节（`0x00`）、常见二进制魔数、UTF-16/32 BOM 及控制字符比例过高的伪装文件；解析器限制最多 `64` 列、单单元格最多 `4,096` 字符、单文件默认最多 `20,000` 行（`CSV_IMPORT_MAX_ROWS`），并对预览显示字段与 `forceImportRows` 长度进行截断/限制。
  - **JSON 备份恢复**：校验 `.json` 扩展名与 MIME 白名单及文件头无 NUL/二进制魔数；严格校验 Schema 白名单（拒绝未知键与 `__proto__`/`constructor`/`prototype`）、嵌套深度（`<= 16`）、各表最大条目数、时间戳格式及全部字符串的 NUL 禁令。
- **本地数据与快照权限**：数据目录与 `backups/` 目录默认使用 `0o700` 权限，SQLite 数据库文件与快照文件使用 `0o600` 权限；快照校验与下载通过 `O_RDONLY | O_NOFOLLOW` 打开并验证 `"SQLite format 3\0"` 文件头魔数后流式输出，拒绝符号链接。
- **响应头与信息脱敏**：全站下发 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`、`Permissions-Policy` 与 `Content-Security-Policy`（含 `frame-ancestors 'none'`、`object-src 'none'`、`base-uri 'self'`），所有 `/api/*` 响应携带 `Cache-Control: no-store`；工作目录外的 `FINANCE_DB_PATH` 在界面与 API 中以 `.../<上级目录>/<文件名>` 脱敏展示，500 异常仅记录服务端日志而不向客户端透传底层 `fs`/SQLite 错误详情。
