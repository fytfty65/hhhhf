# SQLite → PostgreSQL（大象数据库）迁移方案

> 目标：让 Web 端与安卓端通过同一个后端共享一份服务端数据库。
> 勘察日期：2026-11-16。本文结论基于对仓库源码的实地核查，非推测。

---

## 0. 结论先行

**能迁，而且改造面比想象中小。**

最关键的事实：**Web 端和安卓端本来就已经共用同一个后端、同一份数据库了**——两端都只通过 HTTP/WebSocket 调 Go gateway，谁都不直连 SQLite。因此"两端共享数据"这个目标在当前架构下已经成立；本次要解决的其实是"把后端存储从网关本机 SQLite 文件换成服务端 PostgreSQL"，让数据落盘位置服务化、可水平扩展。

由此得到一个极其重要的工程结论：

> **改造全部集中在 gateway 的数据层，Web 端与安卓端零改动。**

- Web（Next.js）：自行推导 `当前主机 + :8080` 作为 API 基址，不碰数据库。
- 安卓（Java/Kotlin + Retrofit/OkHttp）：`BuildConfig.BASE_URL` 指向同一网关，本地只用类 SharedPreferences 的存储（token / 设置 / 快照），**无 Room、无业务 SQLite 库**。
- 换库只需保证网关对外的 HTTP/WS 契约不变，两端完全无感。

数据量很小（`omniroute.db` 约 1.6 MB，31 张表），可以接受**短暂停机迁移**，不需要在线双写那种过度设计。

---

## 1. 现状勘察结论（附证据）

### 1.1 调用链

```
Web (Next.js :3000) ─┐
                     ├─ HTTP/WS ─> Go gateway :8080 ─> SQLite (gateway/data/omniroute.db) + Redis
Android (Retrofit) ──┘                            └─ HTTP ─> ai-service :8000
```

证据：
- `front/`：Next.js 16，无数据库连接代码，`lib/` 全是纯函数与契约测试。
- `android/OmniRouteAndroid/app/src/main/java/com/omniroute/app/core/network/ApiClient.java`：OkHttp + Retrofit，按域拆出 `AuthApi / PlanningApi / CommunityApi / PhotoApi / BudgetApi / MapApi / VariantApi`。
- `android/.../AppContainer.java`：本地存储仅 `SettingsStore / PlanningSnapshotStore / TripBookingStore / TokenStore`（SharedPreferences 类），无 Room/SQLite 业务库。
- 安卓网关地址来自 `app/build.gradle.kts` 的 `buildConfigField("String", "BASE_URL", ...)`，debug 默认 `http://10.0.2.2:8080`，release 由 `keystore.properties` / `OMNIROUTE_BASE_URL` 注入。

### 1.2 网关数据层（改造主战场）

| 文件 | 行数 | 关键内容 |
|---|---|---|
| `gateway/internal/database/db.go` | 492 | 初始化、单写连接、双读池、WAL/busy_timeout/foreign_keys PRAGMA、`schemaVersion=23` 的 23 个版本迁移、Backup/Restore（VACUUM INTO） |
| `.../migrations_fk.go` | 648 | 外键迁移：用 `PRAGMA table_info` / `sqlite_master` 探测并重建表，补外键与删除策略 |
| `.../migrations_indexes.go` | 69 | 高频路径复合索引（`CREATE INDEX IF NOT EXISTS`） |
| `.../write.go` | 84 | `IsRetryableWrite`（识别 `sqlite3.Error` 的 Busy/Locked）、批量写 |
| `gateway/go.mod` | — | `gorm.io/driver/sqlite v1.6.0`、`gorm.io/gorm v1.31.1`、`mattn/go-sqlite3 v1.14.22` |

模型层：`internal/models/db_models.go` 约 31 张表，主键多为 `uint autoIncrement` 与 UUID 字符串；含 `gorm:"type:text"`、`default:'CNY'`、大量 `index` / `uniqueIndex` / 复合唯一索引。

配置项（`gateway/.env.example`）：`DB_PATH`、`BACKUP_DIR`、`BACKUP_RETENTION_DAYS`、`DB_AUTO_BACKUP`。

### 1.3 方言风险扫描（好消息）

- 业务层 `internal/handlers/`、`internal/service/` **无任何 SQLite 专有 SQL**（无 `datetime()` / `strftime` / `julianday` / `group_concat` / `AUTOINCREMENT` / `PRAGMA` / `sqlite_master`）。
- SQLite 专有语法**只出现在** `migrations_fk.go`（表探测/重建）、`db.go`（PRAGMA/备份）及相关测试。
- 结论：GORM 抽象干净，换 driver 后业务代码几乎不用动；工作量集中在 `database/` 目录与迁移重写。

---

## 2. 目标架构与设计原则

```
Web ─┐
     ├─ HTTP/WS（契约不变）──> gateway（无状态，可多实例）──> PostgreSQL 服务端
Android ─┘                          │                          ├─ 用户/行程/社区/房间…
                                    └─ Redis（会话/事件流）     └─ pg_dump 备份
```

设计原则：
1. **契约冻结**：网关对外 HTTP/WS 的路径、请求/响应结构、错误码一律不改，两端零改动。
2. **双驱动并存**：`DB_DRIVER` 环境变量切换 `sqlite` / `postgres`。SQLite 代码路径原样保留，作为回滚退路。
3. **新库不重放历史迁移**：PG 是全新库，直接按当前模型建全表；不重放 23 个 SQLite 历史迁移。
4. **数据一次搬完 + 严谨校验**：停机窗口内导出导入，做行数与抽样字段校验。
5. **可回滚**：迁移前留 SQLite 原文件与 pg_dump，回滚只需切 `DB_DRIVER` 重启。

---

## 3. 逐文件改造清单

### 3.1 依赖与配置

- `go.mod`：新增 `gorm.io/driver/postgres`（推荐底层 `pgx`），保留 sqlite driver（回滚用）。
- `.env.example` / `.env` 新增：

```dotenv
DB_DRIVER=sqlite                 # sqlite | postgres
DATABASE_URL=host=127.0.0.1 user=omni password=*** dbname=omniroute port=5432 sslmode=disable TimeZone=Asia/Shanghai
DB_PATH=./data/omniroute.db      # 仅 sqlite 驱动使用，保留
```

### 3.2 `db.go` 分流重构（核心）

把 `InitDB()` 拆成两条初始化路径：

- `DB_DRIVER=sqlite`：现有逻辑完全不动（版本化迁移、单写连接、读池、WAL、VACUUM 备份）。
- `DB_DRIVER=postgres`：
  - `gorm.Open(postgres.Open(DATABASE_URL), ...)`；
  - 连接池替代单写/读池：设置 `SetMaxOpenConns`（建议 25~50，按 PG `max_connections` 留余量）、`SetMaxIdleConns`、`SetConnMaxLifetime`；
  - `Reader()` 初期直接返回 `DB`（PG 靠 MVCC 支持读写并发，不必拆读池；后续若加只读副本再做读写分离）；
  - 全新库：`AutoMigrate` 全部 31 个模型 → 从 `migrations_fk.go` 提取外键清单补齐约束 → 补复合索引 → 向 `schema_migrations` 写入 `version=23` 标记，避免启动时重放历史迁移；
  - 备份：`Backup()` 在 PG 路径改为调用 `pg_dump`（或交给云数据库自动备份），`validateSQLiteFile` 逻辑仅 SQLite 路径使用。

### 3.3 `write.go` 重试逻辑

SQLite 的 `SQLITE_BUSY` 在 PG 中对应不同错误：`40P01`（deadlock_detected）、`40001`（serialization_failure）。改造 `IsRetryableWrite`：按 `DB_DRIVER` 分别识别 `sqlite3.Error` 与 PG 错误码（`pgconn.PgError`）。初期并发不高可保留简单重试。

### 3.4 不需要改的部分

- 全部 `internal/handlers/`、`internal/service/`、`internal/models/`（GORM 屏蔽方言）。
- 前端与安卓端整个仓库。
- `ai-service/`（Python，与数据库无直连）。

---

## 4. 方言兼容性矩阵

| 关注点 | SQLite 现状 | PostgreSQL 处理 |
|---|---|---|
| 自增主键 | `INTEGER PRIMARY KEY AUTOINCREMENT` / `uint autoIncrement` | GORM 自动映射 `bigserial` |
| UUID 主键 | 字符串列 | 保持 `varchar/text`，无需改模型 |
| 时间字段 | `DATETIME` 字符串 | GORM `time.Time` → `timestamptz`；业务层无 `datetime()` 裸函数，安全 |
| JSON 文本（偏好标签等） | `type:text` 存 JSON 字符串 | 保持 `text`（暂不升 JSONB，避免改动查询语义） |
| 金额 | `BIGINT` 分（v19 已迁移） | 等价 `bigint` |
| 唯一/复合索引 | `uniqueIndex` / `CREATE INDEX IF NOT EXISTS` | GORM 与 PG 均支持，AutoMigrate 直接建 |
| 外键约束 | `migrations_fk.go` 重建表补约束 | 新库建表时直接带约束；从该文件提取清单核对 |
| 读写并发 | 单写 + WAL + 4 读池 | MVCC 连接池；`Reader()` 简化为返回 `DB` |
| 备份 | `VACUUM INTO` + 文件校验 | `pg_dump` / 云数据库自动备份 |

---

## 5. 数据迁移方案

采用 **一次性 Go 迁移工具**（新增 `gateway/cmd/migrate-to-pg`），复用现有 GORM 模型，避免 pgloader 的类型/方言转换坑：

1. 停网关（进入停机窗口），对 SQLite 做一次 `Backup()` 留快照。
2. 工具用两套 GORM 连接：源 = SQLite 只读，目标 = PG。
3. 按外键依赖顺序遍历全部模型，`Find` 出源数据逐表批量 `Create` 到目标：
   - 保留原始主键值（自增 ID 与 UUID 都显式写入）；
   - 批量插入（每批 500~1000 行）控制内存与事务大小；
   - 关闭目标外键检查导入，导完再校验并启用（或按依赖顺序导入）。
4. 校验：逐表比对行数；对关键表（users / trip_plans / rooms / community_posts）抽样比对主键与更新时间；运行 `ForeignKeyReport` 等价检查确认无孤儿行。
5. 校验通过 → 切 `DB_DRIVER=postgres` 重启网关 → 冒烟测试。

> 备选：若不想写工具，可用 `sqlite3 .dump` 导出后手工改方言脚本导入，但外键/类型/`AUTOINCREMENT` 需逐项改，脆弱且不易校验，仅在小数据量临时验证时考虑。

---

## 6. 分阶段实施计划

| 阶段 | 内容 | 产出 | 风险 |
|---|---|---|---|
| P0 准备 | 起 PostgreSQL（开发用本地 Docker，生产用云数据库）；建库建账号；确认网络与 `max_connections` | 可用的 PG 实例 | 低 |
| P1 数据层分流 | 加 `DB_DRIVER`、`DATABASE_URL`；`db.go` 双路径；postgres driver；连接池 | 编译通过，SQLite 模式回归全绿 | 中 |
| P2 PG 初始化 | 新库 AutoMigrate + 外键/索引补齐 + 写入 `version=23` 标记 | 空 PG 库建出等价 schema | 中 |
| P3 迁移工具 | `cmd/migrate-to-pg`；导入 + 校验 | 数据完整落到 PG | 中 |
| P4 切换验证 | 停机窗口内迁移；切驱动重启；网关契约冒烟；**Web + 安卓两端实测** | 两端读写同一份 PG 数据 | 中 |
| P5 收尾 | 观察期（建议 1~2 周）后清理 SQLite 死代码或长期保留作回滚 | 稳定运行 | 低 |

---

## 7. 回滚预案

- **触发条件**：PG 路径出现数据错误、性能问题或无法修复的兼容性问题。
- **回滚动作**：网关 `DB_DRIVER=sqlite` 改回，重启即可——期间 SQLite 原文件与快照一直保留未删。
- **注意**：回滚窗口内若 PG 侧产生了新写入，需评估是否回灌 SQLite（可反向跑一次迁移工具）；因此切换初期应尽快确认，缩短双态分歧时间。
- 保留 SQLite 代码路径与依赖至少到观察期结束。

---

## 8. 风险与工作量

主要风险：
1. **历史迁移的隐含 schema**：`migrations_fk.go` 手工补的外键与删除策略不在模型 tag 里，AutoMigrate 不会自动建；必须从该文件逐条提取清单，在 PG 补建并核对，否则会丢约束。
2. **主键序列**：显式导入自增 ID 后，PG 的 `bigserial` 序列不会自动跟进，需对每个自增表执行 `setval` 校准，否则后续插入会主键冲突。
3. **并发语义差异**：SQLite 串行写 → PG 并发写，重试逻辑与唯一冲突行为需重新验证（已有唯一索引可兜底）。
4. **备份策略切换**：`DB_AUTO_BACKUP` 现有循环依赖 `Backup()`；PG 路径要接 `pg_dump` 或云数据库备份，避免迁移后备份 silently 失效。

工作量粗估（单人）：P1+P2 约 2~3 天，P3 约 1~2 天，P4 视两端回归约 1 天，含观察期的整体交付约 1~1.5 周。

---

## 9. 待确认问题

1. **PG 部署形态**：开发用本地 Docker、生产用云数据库（腾讯云/阿里云 PostgreSQL），还是统一自建？这决定 P0 与备份方案。
2. **停机窗口**：是否允许短暂停机（分钟级）？若要求零停机，则需改为双写方案，工作量显著上升。
3. **历史数据处理**：只搬当前有效数据，还是连同审计/事件表（`planning_events`、`feedback_logs` 等会随时间增长）全量搬？
4. **长期策略**：观察期后是彻底删除 SQLite 代码，还是长期保留双驱动作为灾备？

---

## 10. 交付边界

本方案为**方案设计阶段产出**，尚未改动任何代码。确认上述待定项后，按 P0→P5 顺序实施；每一步完成后执行编译 / 测试 / 冒烟验证再进入下一步。
