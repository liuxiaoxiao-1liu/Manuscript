# Manuscript · 墨章工作台

一个面向校园原创写作与编辑部场景的多人协作写作、审稿与合并工作台。把 Git 式的「分支 → 合并请求 → 评审 → 合并」流程搬进写作：作者在分支里改稿，审稿人逐段评论，主编裁决合并，公开页只展示已合并进主干的内容。

- 在线体验：https://37rkb3gaop7rzfmnc1r.traesite.cn
- 演示项目：《雾都来信》，公开页：https://37rkb3gaop7rzfmnc1r.traesite.cn/p/wudu-film2
- 演示账号（密码均为 `Manuscript-2026`）：
  - 主编 OWNER：`linshen@manuscript-demo.cn`
  - 作者 AUTHOR：`guyan@manuscript-demo.cn`
  - 审稿人 REVIEWER：`suwan@manuscript-demo.cn`

> 演示账号和项目仅用于快速体验。正式使用请在注册页自行创建账号。

## 目录

- [怎么注册 / 登录](#怎么注册--登录)
- [怎么使用](#怎么使用)
- [角色与权限](#角色与权限)
- [本地运行](#本地运行)
- [常用脚本](#常用脚本)
- [项目结构](#项目结构)
- [设计系统与开发文档](#设计系统与开发文档)
- [当前范围与限制](#当前范围与限制)

## 怎么注册 / 登录

1. 打开注册页：`/register`（线上：https://37rkb3gaop7rzfmnc1r.traesite.cn/register）。
2. 填写三项信息：
   - **显示名称**：不能为空，用于页面展示与成员列表。
   - **邮箱**：填写有效邮箱地址，后续用它登录。
   - **密码**：至少 12 位。
3. 点击「注册」后自动登录并进入工作台。
4. 已有账号时，在 `/login` 用「邮箱 + 密码」登录；登录后跳转到「我的项目」，或回到带 `next` 参数的原始页面。
5. 忘记/需要修改密码：登录后在页面内通过修改密码接口修改（`POST /api/auth/password`）。
6. **退出登录**：在任意工作区页面（例如「我的项目」），点击**左侧边栏最底部的个人卡片**（显示用户名和「已登录 · 协作工作台」），在弹出的菜单里点击「登出」即可退出登录并回到 `/login`。

![退出登录入口](docs/screenshots/18-退出登录.jpg)

![注册页](docs/screenshots/01-注册.jpg)

![登录页](docs/screenshots/02-登录.jpg)

**登录方式说明**：当前版本只支持邮箱 + 密码注册/登录，未接入第三方登录；微信、QQ 登录因未取得对应的开发者授权，本版本没有实现。

## 怎么使用

### 1. 新建项目

进入「我的项目」→ 点击「新建项目」，填写：

- **项目标识（slug）**：小写字母、数字、连字符，创建后不可修改。
- **项目名称**：已有项目的展示名。
- **项目简介**（可选）。

创建者自动成为该项目的主编（OWNER），项目默认只有主干 `main`。

![我的项目](docs/screenshots/03-我的项目.jpg)

![新建项目](docs/screenshots/04-新建项目.jpg)

创建完成后进入项目概览，可在这里看到项目页签、搜索、新建分支与项目信息：

![项目概览](docs/screenshots/05-项目概览.jpg)

### 2. 邀请成员

主编进入项目 →「成员与邀请」→「创建邀请」：

- 填写被邀请人邮箱、邀请角色（作者 AUTHOR / 审稿人 REVIEWER）与有效期（小时）。
- 创建成功后，明文邀请令牌**只显示一次**，请立即复制邀请链接发给对方。
- 被邀请人使用**与邀请邮箱一致的账号**登录后打开链接完成兑换；邀请一次性有效，过期、撤销、已使用或身份不符都会被拒绝。

也可在「成员与邀请」中移除成员、交接所有权、撤销尚未处理的邀请。成员关系变更在下一个请求立即生效。

![成员与邀请](docs/screenshots/06-成员与邀请.jpg)

![创建邀请表单](docs/screenshots/06b-创建邀请.jpg)

### 3. 分支写作

- 主编或作者进入项目「分支」→「创建分支」（入口在项目概览的「新建分支」）。
- 在分支列表点击「打开编辑器」进入分支编辑器：
  - 修改段落、新增段落、删除段落（删除会保留墓碑记录）。
  - 点击「提交内容」保存当前全部段落，数组顺序即段落顺序。
- 只有分支所有者可以改写内容；审稿人、读者及其他成员只读。

![分支列表](docs/screenshots/07-分支列表.jpg)

![分支编辑器](docs/screenshots/08-分支编辑器.jpg)

### 4. 提交合并请求

- 作者在项目「合并请求」→「新建合并请求」，选择自己的可写分支，提交评审。
- 提交后生成第 1 轮评审，发起人不得被指派为自己合并请求的审稿人（仅项目有效成员只有 1 人时允许自审例外）。

![新建合并请求](docs/screenshots/09-新建合并请求.jpg)

![合并请求列表](docs/screenshots/10-合并请求列表.jpg)

### 5. 指派与评审

- 主编打开合并请求详情 →「可执行入口」→「指派审稿人」，填写本项目有效成员的用户 ID。
- 审稿人进入「审稿工作台」→ 打开待我审的合并请求：
  - 逐段阅读，在「发表评论」填写评论正文；可填段落 ID 发表行内评论，或填讨论串 ID 回复已有讨论串。
  - 给出「通过」或「请求修改」结论。
- 主编可对合并请求执行「合并」「退回」「关闭」等裁决动作；作者可「撤回」自己发起的合并请求。

![合并请求详情（主编视角）](docs/screenshots/11-合并请求详情-主编.jpg)

![指派审稿人面板](docs/screenshots/12-指派审稿人面板.jpg)

![审稿工作台](docs/screenshots/13-审稿工作台.jpg)

![审稿详情（审稿人视角）](docs/screenshots/14-审稿详情.jpg)

### 6. 冲突处理

- 主干在此期间发生更新时，合并请求会进入「有冲突」状态。
- 主编看到逐段并列冲突视图（主干版本 / 分支版本）及合并影响。
- 作者在受限冲突视图中查看差异，处理冲突后点击「解决后重新提交」，生成新的轮次等待重审。

### 7. 轮次对比与通知

- 合并请求详情 →「轮次对比」可查看每轮时间线、两轮差异（新增 / 删除 / 修改 / 未变化）及 `+ / −` 统计。
- 「通知中心」只展示事件类型与时间，不含标题、正文、成员姓名与项目名；未读数取接口字段，点击通知会按当时权限重新判定可访问性。
- 「收到的邀请」集中查看待处理的邀请记录，不展示邀请令牌。

![轮次对比](docs/screenshots/17-轮次对比.jpg)

![通知中心](docs/screenshots/16-通知中心.jpg)

### 8. 公开页

- 地址形如 `/p/<项目 slug>`，免登录只读。
- 只展示**已合并进主干**的最新版本；不暴露分支、评论、历史入口与成员信息。

![公开页](docs/screenshots/15-公开页.jpg)

### 9. 退出登录 / 退出项目

- **退出登录**：点击左侧边栏最底部的个人卡片 → 在弹出菜单中点击「登出」→ 跳转到 `/login`。退出登录不会删除账号，也不会改变你在各项目中的成员关系。
- **退出项目**：进入项目概览，在右侧栏找到「退出项目」卡片，点击「退出项目」→ 在二次确认条中点击「确认」→ 退出该项目并回到「我的项目」；成员页底部也有同一个「退出项目」入口。

![退出项目入口](docs/screenshots/19-退出项目.jpg)

## 角色与权限

| 角色               | 项目内可执行动作                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------- |
| OWNER（主编）      | 项目设置、成员与邀请、指派审稿人、合并 / 退回 / 关闭、创建分支、评审与评论、公开页          |
| AUTHOR（作者）     | 创建分支、在分支写作并提交内容、发起 / 撤回自己的合并请求、评论、处理自己请求的冲突、公开页 |
| REVIEWER（审稿人） | 查看被指派的分支与合并请求、逐段评论、通过 / 请求修改、拒绝指派、公开页                     |
| READER（读者）     | 查看可见内容、只读访问公开页，不能写入                                                      |

补充规则：

- 同一用户在多个项目中可以有不同角色；项目内权限为所持全部角色的并集。
- 不可见资源统一返回 404（不通过 401/403 暗示资源是否存在）；可见但操作不允许才返回 403。
- 权限不缓存，成员关系或角色变化在下一次请求立即生效。
- 项目归档后全站只读，写入口禁用。

## 本地运行

### 环境要求

- Node.js >= 20.9.0
- pnpm 12.3.4
- PostgreSQL 16（可用仓库内 `docker-compose.yml` 的 `postgres` 服务）
- （可选）Docker / Docker Compose 一键启动完整栈

### 方式一：Docker Compose 启动完整栈

```bash
cp .env.example .env
# 修改 .env 中的 SESSION_SECRET / CURSOR_SECRET 等配置
docker compose up --build
```

启动后访问 http://localhost:3000 ，服务包含 `app`（Next.js）与 `worker`（outbox 通知投递）、`postgres`，并自动执行数据库迁移。

### 方式二：本机开发

```bash
cp .env.example .env
# 确保 .env 中 DATABASE_URL 指向可用的 PostgreSQL

# 1. 启动数据库（或使用本机已有 PostgreSQL）
docker compose up -d postgres

# 2. 安装依赖
pnpm install

# 3. 执行数据库迁移
pnpm db:migrate

# 4. 启动 Web 开发服务（默认 http://localhost:3000）
pnpm dev

# 5. 另开终端启动通知投递 worker
pnpm worker
```

首次打开 http://localhost:3000 ，进入 `/register` 注册第一个账号即可开始使用。健康检查地址：`/api/health/ready`。

### 环境变量

配置项见 [.env.example](.env.example)，主要包含：

| 变量                                                                    | 说明                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------ |
| `APP_URL`                                                               | 应用对外地址，部署或反向代理时必须是真实公网地址 |
| `DATABASE_URL`                                                          | PostgreSQL 连接串                                |
| `SESSION_SECRET`                                                        | 会话签名密钥（至少 32 字符）                     |
| `CURSOR_SECRET`                                                         | 分页游标签名密钥（至少 32 字符）                 |
| `PORT`                                                                  | Web 服务监听端口，默认 3000                      |
| `WORKER_POLL_INTERVAL_MS` / `OUTBOX_BATCH_SIZE` / `OUTBOX_MAX_ATTEMPTS` | worker 轮询与 outbox 投递参数                    |
| `LOG_LEVEL`                                                             | 日志级别                                         |

> 生产环境请使用随机高强度密钥，并把 `APP_URL` 设置为实际访问域名（否则 SSR 自请求协议/域名不匹配会导致登录后页面异常）。

### 生产构建

```bash
pnpm build
pnpm start        # 需要先执行数据库迁移，并另外启动 pnpm worker
```

## 常用脚本

| 命令                                     | 用途                                            |
| ---------------------------------------- | ----------------------------------------------- |
| `pnpm dev`                               | 启动 Next.js 开发服务器                         |
| `pnpm build` / `pnpm start`              | 生产构建 / 启动                                 |
| `pnpm worker`                            | 启动 outbox 通知投递 worker                     |
| `pnpm lint`                              | ESLint 检查                                     |
| `pnpm typecheck`                         | TypeScript 类型检查                             |
| `pnpm test`                              | 运行全部 Vitest 测试                            |
| `pnpm test:unit`                         | 运行单元与契约测试                              |
| `pnpm test:integration`                  | 运行集成测试（串行）                            |
| `pnpm test:e2e`                          | 运行 Playwright 浏览器 E2E（需先 `pnpm build`） |
| `pnpm check`                             | 文档一致性、契约与令牌同步检查                  |
| `pnpm gen:contracts` / `pnpm gen:tokens` | 从文档生成枚举契约 / 设计令牌                   |
| `pnpm db:generate` / `pnpm db:migrate`   | 生成数据库迁移 / 执行迁移                       |
| `pnpm format` / `pnpm format:check`      | 代码格式化 / 校验                               |

## 项目结构

```
app/                    Next.js App Router 页面、API 路由与前端功能模块
  api/                  认证、项目、分支、合并请求、通知、邀请、公开页等接口
  features/             认证、写操作、评论、搜索、工作台等前端逻辑
  shared/               API 客户端、类型定义、格式化工具与共享 UI
contracts/              由 docs/dev 生成的枚举契约与设计令牌（禁止手改）
db/                     Drizzle ORM schema 与 SQL 迁移
docs/                   开发文档（事实源）与 ADR 架构决策
scripts/                文档一致性检查、契约生成、设计令牌生成
server/                 服务端领域逻辑、服务层与数据访问
tests/                  单元、契约、集成与 E2E 测试
worker/                 outbox 通知投递 worker
public/                 静态资源（壁纸等）
```

## 设计系统与开发文档

- 界面设计系统：Slate Glass · B2B v2.0，32 个 Figma 画板；令牌定义在 [docs/dev/06-design-system.md](docs/dev/06-design-system.md)，由 `scripts/gen-tokens.py` 生成到 `contracts/tokens.css` / `contracts/tokens.ts`。
- 开发文档索引与内容归属：[docs/dev/README.md](docs/dev/README.md)
- 公共契约（角色、状态、不变量、错误码）：[docs/dev/01-common.md](docs/dev/01-common.md)
- 后端、前端、UI/UX、测试、工程设计规范：[02-backend.md](docs/dev/02-backend.md)、[03-frontend.md](docs/dev/03-frontend.md)、[04-uiux.md](docs/dev/04-uiux.md)、[05-qa.md](docs/dev/05-qa.md)、[07-engineering-standards.md](docs/dev/07-engineering-standards.md)
- 技术栈决策：[docs/adr/0001-tech-stack.md](docs/adr/0001-tech-stack.md)
- 协作规则与提交门禁：[AGENTS.md](AGENTS.md)

## 当前范围与限制

本版本已实现：

- 邮箱 + 密码注册/登录/登出、CSRF 防护、限流与密码修改
- 项目、成员与邀请、分支与段落编辑、合并请求、评审、冲突双视图、轮次对比、评论与讨论串、通知、项目内搜索、公开页
- 权限裁剪、乐观锁合并、幂等命令、outbox 通知投递 worker

明确未包含或不在范围内：

- 微信 / QQ 第三方登录（未取得开发者授权，未实现）
- 全局搜索、多审稿人并行评审、合并请求重开、主干直接编辑
- 读者侧评论 / 点赞 / 订阅、邮件通知、邀请链接社交分享预览
- 项目归档后的恢复
