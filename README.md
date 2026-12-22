# finance-tracker

单用户、本地离线运行的个人记账工具（第一版 · 电脑 Web 端），支持购物记录、周期订阅管理、月度支出统计看板与 CSV 导出。

## 功能概览

- **统计看板（首页 `/`）**：按月份查看当月总支出（购物记录 + 当月应扣订阅）、分类占比饼图、购物 vs 订阅占比、近 12 个月支出趋势柱状图，以及 7 天内即将扣费订阅提醒。
- **购物记录（`/purchases`）**：支持增删改查（名称、金额、分类、日期、购买渠道、备注），支持按月份、分类筛选及按商品名称搜索，支持导出 CSV。
- **订阅管理（`/subscriptions`）**：支持增删改查（名称、金额、周期月付/年付、开始日期、下次扣费日、状态在用/已取消、分类、备注）；自动按周期推算下次扣费日；顶部汇总「在用订阅每月合计」（年付折算成月）；高亮 7 天内即将扣费的订阅；支持导出 CSV。
- **分类与设置（`/settings`）**：支持新增与删除消费分类（预置：餐饮、日用、数码、服饰、交通、娱乐、其他）；删除已使用的分类时，关联记录会自动归入「其他」；提供全量 CSV 导出与本地数据库信息。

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

打开 http://localhost:3000，健康检查地址为 http://localhost:3000/api/health。默认映射 `3000:3000` 会监听所有主机接口。应用没有登录保护，若仅本机使用，建议将端口映射改成 `127.0.0.1:3000:3000`。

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

恢复会覆盖同名文件。请先单独备份当前数据，使用可信的归档，并把下面的路径替换为上一步输出的文件名。若在新机器恢复，先运行 `docker compose build app`。

```bash
backup="$HOME/finance-20261222-120000.tar"
tar -tf "$backup" &&
  docker compose stop app &&
  docker compose run --rm -T app tar -C /app/data -xf - < "$backup" &&
  docker compose up -d
```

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
