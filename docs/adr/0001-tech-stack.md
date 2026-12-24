# ADR 0001：技术栈选型

- 状态：已接受
- 日期：2026-12-15
- 决策人：项目负责人

## 背景

本项目的约束来自 [权限与状态规格](../dev/01-common.md) 与 [工程实践规范](../dev/07-engineering-standards.md)：

1. 22 条状态转移、8 个状态、20 个业务码，规则密度高，靠人肉记不住。
2. 合并链路有并发语义：行锁、条件 UPDATE、乐观锁 token、幂等键。
3. 冲突检测按段落求交集，段落 ID 稳定且不回收。
4. 公开页必须匿名可读、可被搜索引擎抓取、可缓存。
5. 通知走 outbox 异步投递，失败重试。
6. 设计令牌需要映射到代码，禁止硬编码。
7. 长期由一人开发，运维复杂度必须低。

## 决策

| 层 | 选型 | 版本基线 |
|---|---|---|
| 语言 | TypeScript | Node 20 LTS（要求 >=20.9.0） |
| 全栈框架 | Next.js App Router | 15.x |
| UI | React + Tailwind CSS + Radix Primitives | React 19 / Tailwind 4 |
| 入参校验与契约 | Zod | 4.x |
| 数据库 | PostgreSQL | 16 |
| 数据访问 | Drizzle ORM + drizzle-kit | 最新稳定 |
| 认证 | 服务端 Session + HttpOnly Cookie | 自建 |
| 后台任务 | 独立 worker 进程 + outbox | 自建 |
| 测试 | Vitest + Testcontainers + Playwright | 最新稳定 |
| 包管理与质量 | pnpm + ESLint 9 + Prettier + secretlint | 最新稳定 |
| 部署 | 自建 Docker Compose；托管部署 app 单进程 | 自建为 app + worker + postgres；托管场景 app 单进程，PostgreSQL 与 worker 置于外部 |

形态：**单仓双进程**。`app/` 跑 Next.js，`worker/` 跑 outbox 派发，两侧共享 `server/` 领域层与 `db/` 数据层。领域逻辑不依赖 Next.js 运行时，保证单测可以直接调，也保证将来拆服务时能整体搬走。

## 备选方案与取舍

### 整体形态

| 方案 | 取舍 |
|---|---|
| Next.js 单仓双进程（采纳） | 公开页 SSR 与 API 同仓，运维最轻；代价是领域逻辑必须纪律性地下沉，否则会被框架细节污染 |
| NestJS + React 分离 | 分层更清晰，但公开页 SEO 要单独做一摊，部署两套，MVP 阶段不划算 |
| FastAPI + Nuxt | 后端体验好，但前后端两套语言与两套类型定义，单人维护成本高 |

### 数据库

| 方案 | 取舍 |
|---|---|
| PostgreSQL（采纳） | 部分唯一索引可直接表达「同一 MR 同一 client_request_id 只能有一条」；`timestamptz`、JSONB、`FOR UPDATE SKIP LOCKED` 都是本项目刚需 |
| MySQL | 无部分唯一索引，幂等只能靠额外表模拟；JSON 能力与锁语义都弱一档 |

### 数据访问

| 方案 | 取舍 |
|---|---|
| Drizzle（采纳） | 贴近 SQL，事务、行锁、条件更新、锁序都能显式写出；迁移文件可评审 |
| Prisma | 生态成熟，但 `FOR UPDATE` 与部分索引仍需退回 raw SQL，锁逻辑会分裂在两处 |

### 认证

| 方案 | 取舍 |
|---|---|
| 服务端 Session（采纳） | 权限不缓存、角色变更下一个请求即生效，与 [01-common](../dev/01-common.md) 规则 16 一致；踢人只需删会话 |
| JWT | 无状态省一次查询，但与「权限不缓存」冲突，改角色要等过期或额外维护黑名单 |

## 影响

### 正面

- 单一语言，状态机与错误码可用联合类型表达，编译期就能挡住大半非法状态。
- 公开页 SSR 与 ETag 缓存直接用框架能力，不需要再搭一层。
- 事务与锁可以按规格原样实现，不被 ORM 抽象扭曲。
- 测试分三层：领域单测（快）、真库集成（容器）、E2E 与视觉回归（Playwright）。

### 负面与应对

| 风险 | 应对 |
|---|---|
| Next.js 容易把业务写进页面与 route handler | 强制分层：route handler 只做解析与鉴权入口，逻辑进 `server/`；评审按 07 §3 检查 |
| App Router 的缓存语义容易误用 | 公开页显式声明缓存策略，权限相关一律不缓存 |
| 单进程 worker 与 web 共享数据库连接池 | worker 独立连接池，池大小单独限制 |
| 单人维护，工具链易腐化 | 第 0 个 PR 一次性把格式化、lint、CI、迁移、契约生成配好 |

## 第 0 个 PR 的交付范围

按 [07 §5](../dev/07-engineering-standards.md) C-1，技术栈确定后的第一个 PR 必须包含：

- `package.json`、`pnpm-lock.yaml`、`tsconfig.json`
- ESLint 9 平铺配置 + Prettier + secretlint，含 `no-restricted-syntax` 禁用 `innerHTML`、`eval`、`new Function`
- `docker-compose.yml`（app + worker + postgres）
- Drizzle 配置与首版迁移目录
- 契约生成脚本 `scripts/gen-contracts.py`：从 `docs/dev/01-common.md` 与 `docs/dev/02-backend.md` 生成 `contracts/enums.ts` 与 `contracts/enums.json`（状态、关闭来源、事件类型、错误码、角色、邀请角色、讨论串状态、内容来源类型、转移 ID），代码只引用生成物；不引入 OpenAPI
- CI 流水线：lint → 类型检查 → 单测 → 构建 → 依赖扫描
- `.env.example` 与启动时必填校验

## 后续

- 选定具体 ORM 版本后，把锁序与条件更新写成可复用的仓储方法，避免各接口手写。
- 引入 OpenAPI 后，[01-common](../dev/01-common.md) 仍是字段语义的唯一来源，OpenAPI 由它派生，不允许反向成为第二事实源。

## 修订记录

| 日期 | 变更 | 原因 |
|---|---|---|
| 2026-12-24 | 运行基线 Node 22 LTS → Node 20（`engines >=20.9.0`），CI 运行时同步为 Node 20；部署形态补充托管场景（app 单进程，PostgreSQL 与 worker 外置） | 目标托管运行时固定为 nodejs20，且不允许托管数据库与独立 worker |
| 2026-12-15 | 契约同步机制采纳「文档 → TS/JSON 契约生成物」：`scripts/gen-contracts.py` 从 `docs/dev/01-common.md` / `02-backend.md` 生成 `contracts/enums.ts` 与 `contracts/enums.json`，代码只引用生成物；第 0 个 PR 清单中的契约生成条目同步改为与实现一致；未引入 OpenAPI | 单一事实源仍是 01 / 02，生成物只做代码侧引用；当前 API 面由 01 §7 / §8 与 02 §11.1 的 DTO 表定义，不引入 OpenAPI 以避免双事实源 |
| 2026-12-15 | Zod 3.x → 4.x；`pnpm.overrides` 将 postcss 固定到 8.5.35 | 修复 GHSA-mrhx-c7xc-m3w5（Zod < 4.6.6 内存耗尽）与 Next 15 内嵌 postcss 8.4.31 的安全公告；本项目 Zod 用法限于对象校验与枚举，升级无 API 破坏 |

