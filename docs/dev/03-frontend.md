# 03 前端开发文档

本文档规定「数据怎么变成界面」，不规定视觉风格（见 [04-uiux.md](./04-uiux.md)）。

## 1. 职责边界

| 前端负责 | 前端不负责 |
|---|---|
| 按返回数据渲染，不做权限推断 | 判断「我能不能看」——服务端已经裁剪过 |
| 状态到界面的映射 | 状态合法性——非法请求服务端会拒绝 |
| 404 的统一表现 | 区分「无权」与「不存在」——规范要求二者同形 |
| 分页游标透传 | 计算可见集合 |
| 权限变更后失效本地视图 | 缓存权限 |

核心原则：**前端不推测权限。** 服务端返回 404 就是「资源不存在」，不允许前端根据角色自行改文案或做不同的空态。

服务端渲染取数（`app/features/http/read.ts` 的 `serverApiFetch`）用当前请求的同源地址回环调用 HTTP 接口并透传 Cookie；Host 必须通过合法主机名/IP + 可选端口的字符白名单校验，非法或缺失时回落本机默认地址，禁止把任意 Host 拼进目标 URL（防止 Host 头注入与把 Cookie 导向外部地址）。回环主机（`localhost` / `127.x.x.x` / `[::1]`）走明文 `http`，其余 Host 一律走 `https`；不读取网关注入的协议标记，避免公网 `http` 自请求被边缘 308 重定向到 `https` 后剥离 Cookie，导致服务端渲染误判未登录。

## 2. 状态 × 身份 → 界面落点

每个格子标的是「该身份在该状态下能看到的入口」。没有列出的入口就是不显示。

| 状态 | 主编 | 发起人 | 协作者 | 审稿人 | 读者 |
|---|---|---|---|---|---|
| 待指派 | 裁决区：指派审稿人、关闭 | 状态条：撤回、协作管理 | 只读详情 | 不可见 | 不可见 |
| 审稿中·待我审 | 裁决区：撤销指派、改派、关闭 | 状态条：撤回、协作管理 | 只读详情 | 工作台详情：通过、请求修改、拒绝指派 | 不可见 |
| 审稿中·待我修改 | 裁决区：撤销指派、改派、关闭 | 状态条：重新提交、撤回、协作管理 | 只读详情，提示「等待发起人修改」 | 工作台列表行：等待作者 | 不可见 |
| 已通过待合并 | 裁决区：合并、退回、关闭 | 状态条：撤回、协作管理 | 只读详情 | 工作台列表行：已通过·待合并 | 不可见 |
| 已通过·有冲突 | 全量面板：退回、关闭 | 受限面板：解决后重新提交、撤回、协作管理 | 只读详情，提示「发起人处理冲突中」 | 工作台列表行：已通过·冲突待解 | 不可见 |
| 已通过·自审 | 裁决区：合并（二次确认）、关闭 | 同一人，以主编视角呈现 | 不存在 | 不存在 | 不可见 |
| 已合并 | 状态条：已合并 | 同左 | 同左 | 工作台列表行：已通过·已合入 | 统一 404；公开页无状态条 |
| 已关闭 | 状态条：按 `close_reason` 显示 | 同左 | 同左 | 仅当前被指派者可见，已解派者 404 | 统一 404 |

**协作管理**入口只在非终态出现。终态 MR 不允许增删协作者。

## 3. 按钮共存

同一格出现多个身份时，先定「以谁的视角呈现」，再定「抑制哪些按钮」。**按钮是否存在，只看上一节的表；本节只管叠加时显示谁。**

| 叠加 | 处理 |
|---|---|
| 发起人 + 主编 | 以发起人视角呈现，只显示一个「结束合并请求」入口：`approved_self` 走关闭（记 `owner_closed`），其余走撤回（记 `author_withdrawn`）。抑制「撤销指派」「改派」 |
| 协作者 + 主编 | 不会发生，无需处理 |
| 审稿人 + 主编（非发起人） | 以审稿人视角呈现，裁决区照常显示；合并自己刚通过的 MR 时弹二次确认「你正在合并自己审阅通过的请求」 |
| 发起人 + 审稿人 | 不会发生，无需处理 |
| 协作者 + 审稿人 | 不会发生，无需处理 |

判定「我与该 MR 的关系」的优先级：发起人 > 协作者 > 被指派审稿人 > 主编。

**身份集合与合并 token**：`MergeRequestDetail` 返回 `main_revision_token`（合并请求体 `expected_main_revision_token` 直接取该字段，不再从公开页投影获取）与 `viewer_relations`（当前用户全部关系，按上方优先级排序、首项等于 `viewer_relation`）。上表「审稿人 + 主编（非发起人）」叠加时的合并二次确认按 `viewer_relations` 判定（含 `assignee` 与 `owner` 且不含 `author`）。

## 4. 路由与 404

| 场景 | 表现 |
|---|---|
| 接口返回 404 | 落到统一「资源不存在」页，提供「返回我的项目」出口 |
| 接口返回 403 | 提示「无权执行该操作」，页面保持原位，不跳转 |
| 接口返回 401 | 跳登录页，登录成功后回到原路径；不显示「无权」字样 |
| 未登录打开需要登录的入口 | 入口层直接跳登录页，不让页面先渲染再失败 |
| 已解派审稿人打开旧页面 | 拦截 404，提示「你已不再被指派」 |
| 已移出协作者打开旧页面 | 拦截 404，提示「你已不再是该合并请求的协作者」 |
| 成员被移除后打开旧页面 | 拦截 404，清空本地状态，先落本地草稿再跳转 |
| 邀请兑换失败 | 统一提示「链接无效」，不区分过期 / 撤销 / 已用 / 身份不符；身份匹配且项目已归档按 410 `project_archived` 展示项目已归档提示（不显示为「链接无效」） |

不允许为「有权 / 无权」设计两套页面或两套文案，那会泄露资源存在性。项目内只读资源未登录仍返 404，未登录 401 只出现在认证接口、显式登录入口、需要登录的跨项目视图与依赖登录的写操作入口（见 [01-common.md](./01-common.md) §8），因此前端不得把 404 翻译成「请先登录」。

### 4.1 页面路由与三态分流

| 路由 | 页面 / 用途 | 入口与鉴权 | 失败分流 |
|---|---|---|---|
| `/` | 站点首页入口 | 免登录 | — |
| `/login`、`/register` | 登录 / 注册 | 显式登录入口 | 见 §11 |
| `/my-projects` | 我的项目列表，含「创建项目」「收到的邀请」入口 | 登录用户本人 | 401 跳登录并回原路径；404 统一页；其余原位提示 |
| `/projects/new` | 创建项目输入页 | 已登录用户；入口层先读会话，未登录 401 跳登录并回 `/projects/new` | 401 跳登录；404 统一页；400 `invalid_request` 按字段标红；410 `project_archived` 置灰并显示只读提示；403 原位提示 |
| `/projects/[slug]` | 项目概览：角色徽章、简介、项目内搜索、入口（合并请求 / 成员列表 / 公开页）、新建分支、退出项目 | 公开基本信息任何人可读（含未登录与非成员，白名单字段见 [02-backend.md](./02-backend.md) §10；成员额外拿到自己的角色 `viewer_roles` 并据此显示项目内入口）；写入口依赖登录 | 404 统一页（项目不存在）；归档项目按响应只读并置灰写入口；其余原位提示；写入口未登录 401 跳登录并回原路径 |
| `/projects/[slug]/branches` | 分支列表：名称、创建者、只读 / 可写标记、关联 MR 状态与入口；`OWNER` / `AUTHOR` 显示「创建分支」入口 | 项目有效成员，按 01 §5 分支列表可见性裁剪；未登录与不可见同形 404 | 404 统一页；410 原位只读提示；其余原位提示 |
| `/projects/[slug]/settings` | 项目设置：编辑名称与简介；`slug` 只读展示；公开页地址与查看入口 | 仅主编：读取 `GET /api/projects/[slug]`，响应 `viewer_roles` 不含 `OWNER` 时落统一 404；写入口依赖登录与 CSRF | 401 跳登录回原路径；404 统一页；400 按字段标红；403 / 410 原位提示 |
| `/projects/[slug]/merge-requests/new` | 新建合并请求：选择来源分支并提交 | 登录用户且为项目成员；MR 列表页对 `viewer_roles` 含 `OWNER` / `AUTHOR` 显示入口；候选只取分支列表中 `writable = true` 的条目 | 401 跳登录回原路径；404 统一页；400 / 403 / 409 `active_mr_exists` / 410 原位提示 |
| `/projects/[slug]/merge-requests` | MR 列表（标准列表信封分页） | 项目有效成员；未登录按不可见 404（01-common §8） | 404 统一页；其余原位提示 |
| `/projects/[slug]/mrs/[mrId]` | MR 详情：状态条、可执行入口、评论与讨论串 | 按 MR 可见性；未登录与不可见均 404 | 见 §4、§11 |
| `/projects/[slug]/mrs/[mrId]/conflicts` | 冲突面板 | 主编 / 发起人 | 404 统一页 |
| `/projects/[slug]/mrs/[mrId]/rounds` | 轮次对比：按轮次列出段落快照与相邻轮次差异 | 按 MR 可见性（01 §5 轮次行）；未登录与不可见均 404 | 404 统一页；410 原位提示 |
| `/projects/[slug]/branches/[branchId]` | 分支详情与分支提交编辑器 | 主编、所有者、协作者、被指派审稿人；未登录与不可见均 404 | 404 统一页；410 锁定编辑并显示只读提示；400 按字段标红；403 原位提示 |
| `/projects/[slug]/members` | 成员列表、成员管理、发出的邀请管理、退出项目 | 项目有效成员；未登录与不可见均 404 | 404 统一页；410 只读并置灰写入口；写失败按 §11 分流 |
| `/workbench` | 审稿工作台 | 已登录任何用户；未登录 401 跳登录并回 `/workbench` | 401 跳登录；404 统一页；其余原位提示 |
| `/invitations` | 收到的待处理邀请列表 | 登录用户本人；未登录 401 跳登录并回 `/invitations` | 401 跳登录；404 统一页；其余原位提示 |
| `/invitations/[token]` | 邀请兑换页 | 显式登录入口：未登录先登录并回本页；登录后服务端校验身份匹配、邮箱已验证 | 401 跳登录；404 统一页；`invite_invalid` / `invite_role_invalid` 落 `?state=invalid` 显示「链接无效」；身份匹配且 `project_archived` 落 `?state=archived` 显示归档提示；成功跳 `/my-projects` |
| `/p/[slug]` | 公开页（免登录只读） | 任何人；不可见 404 统一页 | 404 统一页 |
| `/notifications` | 站内通知 | 登录用户本人；未登录 401 跳登录并回原路径 | 401 跳登录；404 统一页；通知目标 404 提示「内容已不可访问」 |

输入页 / 三态 / 错误分流统一口径：写入口输入页（创建项目、创建分支、提交内容、创建邀请、发表评论、MR 动作）一律「客户端前置校验 → 提交中禁用 → 服务端裁决」；错误按 §11 分流，401 跳登录并保留原路径，404 落统一资源不存在页，403 原位提示，410 置灰写入口并显示只读提示，400 按字段标红（slug 占用与形状非法同码，不区分原因）。列表页三态固定为：加载态、空态（文案见 [04-uiux.md](./04-uiux.md) §3.3）、失败态（401 / 404 按上表分流，其余原位提示）。

### 4.2 全局导航与入口显隐

- 壳层分三种：① 已登录且非公开页（路径不以 `/p` 开头、非登录/注册/邀请兑换页）：左侧 224px 侧边栏 + 60px 顶栏 + 内容区（`AppShell`，见 [06-design-system.md](./06-design-system.md)「Layout & Spacing」）；② 登录 / 注册页：品牌分栏页（左 620px 品牌区、右侧表单卡），不显示工作区入口；③ 公开页 `/p/[slug]` 与邀请兑换 `/invitations/[token]`：极简公开页头（仅站点标识与会话/登录入口），不显示工作区内部入口。
- 工作台级导航（侧边栏「工作台」分组）只依据会话状态与路径前缀：已登录显示「我的项目」「审稿工作台」「通知中心」「收到的邀请」；未登录显示「登录」「注册」；已登录显示显示名与「登出」入口（侧边栏底部用户卡菜单与顶栏头像区，登出行为同原全局导航）。
- 侧边栏「当前项目」分组只在项目路由（`/projects/[slug]/...`）下出现，项目名与入口显隐只依据壳层读取的项目概览响应 `viewer_roles`（与项目概览页入口规则一致：有效成员显示「项目概览」「合并请求」「分支」；角色含 `OWNER` 显示「成员与邀请」「设置」）；不得读取缓存权限，路径切换或权限版本变化后重新拉取。
- 会话刷新只在登录 / 注册 / 登出等会话变化事件或显式触发时静默重取（不切回 loading、不随每次路由切换重置）；会话查询失败时在导航区原位展示带 requestId 的错误提示，不静默当成已登录或未登录。
- 公开页 `/p/[slug]` 保留站点标识、公开导航（正文 / 本期目录 / 关于本刊）与会话入口，不显示任何站内工作区内部入口（我的项目、工作台、邀请、通知）。
- 顶栏搜索框为装饰性入口时不得伪造结果：在项目路由内聚焦并在项目概览页定位项目内搜索区块，在工作台页链接至 `/my-projects` 搜索；无可用搜索目标的页面不渲染可输入框。
- 我的项目页 `/my-projects` 固定提供「创建项目」（`/projects/new`）与「收到的邀请」（`/invitations`）两个入口。
- 项目概览页入口只按本次响应字段渲染：有效成员显示「合并请求」「分支」「退出项目」；角色含 `OWNER` 显示「成员列表」「项目设置」；角色含 `OWNER` 或 `AUTHOR` 显示「新建分支」；所有人显示「公开页」。
- MR 列表页对 `viewer_roles` 含 `OWNER` 或 `AUTHOR` 显示「新建合并请求」入口；MR 详情页对可见者显示「轮次对比」入口；分支列表页对 `viewer_roles` 含 `OWNER` 或 `AUTHOR` 显示「创建分支」入口（新建分支表单仍在项目概览页 `/projects/[slug]`）。
- 成员页的「创建邀请」「发出的待处理邀请」「移除成员 / 交接所有权」仅 `OWNER` 可见，其他身份不显示；直接访问由服务端按 404 / 403 裁决。

### 4.3 公开页

- 路由 `/p/[slug]`，调用 `GET /api/public/projects/[slug]`，免登录只读；不可见统一 404。
- 正文按 `paragraphs[].position` 升序渲染段落，空正文段落过滤不渲染；段落正文按纯文本节点渲染，不解析 HTML。
- 页面展示项目名称、`intro`（非空时）与版本信息；正文为空时显示空态「暂无正文」。
- 公开页不出现状态条、自审标记、评论、成员信息、分支或主干历史入口，也不显示任何站内工作区内部入口（见 §4.2 与 [04-uiux.md](./04-uiux.md) §6 评审清单）。

## 5. 列表与分页

- 列表响应含 `items[]`、`total`、`next_cursor`、`snapshot_token`。
- 翻页时必须携带首次响应返回的 `snapshot_token`，服务端据此保证可见集合与 `total` 一致；仅带 `cursor` 不带 `snapshot_token`、或令牌过期 / 签名不符均返 400 `invalid_cursor`，按 §11 重置为第一页。
- `total` 直接展示，不要在前端重算。
- 页大小缺省 20、上限 100（见 [02-backend.md](./02-backend.md) §10），不要请求更大值，也不要在前端写死页大小假设。
- 游标不要在前端解析或拼接。
- 字段键集以 [02-backend.md](./02-backend.md) §11.1 的 DTO 清单为单一事实源，`app/shared/api/types.ts` 只做同名映射，不新增或改名。
- 成员列表没有列表信封，只有 `items`（`user_id`、`display_name`、`roles`、`joined_at`）与 `total`；展示成员时优先显示服务端返回的 `display_name`，`user_id` 只用于操作参数与键，不从会话或缓存补猜其他字段。
- 我的项目条目键集为 `project_id`、`slug`、`name`、`roles`、`archived`、`read_only`；对外寻址用 `slug`，`project_id` 只用于键与请求参数。
- 评论列表同样使用列表信封（`items`、`total`、`next_cursor`、`snapshot_token`），请求参数 `scope=latest|all` 语义见 §8。
- 项目内搜索：调用 `GET /api/projects/[slug]/search`，查询参数仅接受 `q`、`cursor`、`snapshot_token`、`page_size`（未知键或重复键按 400 `invalid_request`）；`q` 去首尾空白后 1–100 字符；响应为列表信封，条目键集见 [02-backend.md](./02-backend.md) §11.1 的 `ProjectSearchItem`（主干段落 / 分支段落 / 评论三类形状），`snippet` ≤ 200 字符。

### 5.1 创建项目、创建分支与提交内容

- 创建项目入口：调用 `POST /api/projects`，提交 `{ slug, name, intro? }`；成功后以响应 `{ project_id, slug, name, intro, role, main_revision_seq, main_revision_token, permission_version }` 为准跳入该项目，不在前端自行补造 `role` 或主干标识；响应键集以 [02-backend.md](./02-backend.md) §11.1 的 `CreateProjectResult` 为准。
- 新建分支入口：调用 `POST /api/projects/[slug]/branches`，提交 `{ name }`；成功后以响应 `{ branch_id, project_id, name, owner_id, abandoned_mark }` 为准，不根据当前角色推断所有者或可写状态。
- 提交内容入口：调用 `POST /api/projects/[slug]/branches/[branchId]/commits`，提交完整段落快照 `{ paragraphs: [{ paragraph_id, content }] }`（`paragraph_id = null` 表示新段落，数组顺序即 `position`）；成功后以响应 `{ commit_id, branch_id, seq, content_hash, paragraphs }` 为准并重新拉取分支详情，不在前端本地合并或改写旧快照。
- 以上写请求统一从会话取 `X-CSRF-Token` 随请求头发送；错误处理按 §11：未登录 401 跳登录并回原路径，页面保持原位的 403 提示无权，404 落统一资源不存在页，410 `project_archived` 置灰写入口并显示只读提示，400 `invalid_request` 按字段标红（slug 占用与形状非法同码，不区分原因）。
- 分支可写性以分支详情响应里的 `writable` 字段为准，不按角色自行推断。
- 页面落点与实现一致：创建项目页 `/projects/new`，新建分支表单在项目页 `/projects/[slug]`，分支提交编辑器在 `/projects/[slug]/branches/[branchId]`，成员与邀请管理在 `/projects/[slug]/members`；成功后跳转分别取响应里的 `slug` 与 `branch_id`，不在前端补造角色或主干标识。

### 5.2 待处理邀请列表

- 收到的待处理邀请：调用 `GET /api/invitations`，未登录 401 `unauthenticated`；响应为列表信封（`items`、`total`、`next_cursor`、`snapshot_token`），条目键集 `ReceivedInvitationItem`（`invitation_id`、`project_id`、`project_slug`、`project_name`、`role`、`expires_at`、`created_at`），只含 pending（未用、未撤销、未过期），按 `expires_at` 升序。
- 发出的待处理邀请：调用 `GET /api/projects/[slug]/invitations`，仅主编（未登录与其他身份同形 404 `not_found`，归档项目 410 `project_archived`）；响应为列表信封，条目键集 `SentInvitationItem`（`invitation_id`、`role`、`normalized_value`、`expires_at`、`created_at`），只含 pending，按 `expires_at` 升序。
- 两个列表响应均不含邀请令牌明文与哈希；不要拿创建邀请响应里的 `token` 去补全列表字段，列表展示不依赖令牌。
- 收到的邀请页 `/invitations` 展示 `project_name`、`project_slug`、角色、`expires_at`，条目链接指向 `/projects/[project_slug]`；本页只展示与跳转，不展示邀请令牌，兑换仍需通过收到的邀请链接完成。
- 创建邀请响应里的 `token` 只在当前页面内存中持有并仅显示一次，离开页面或点击隐藏即清空；不写入 `localStorage`、`sessionStorage` 或 URL（同 §11 令牌原则）。

### 5.3 项目内搜索 UI 落点

- 入口在项目概览页 `/projects/[slug]` 的「项目内搜索」区块，调用 `GET /api/projects/[slug]/search`；输入框先按 `q` 去首尾空白后 1–100 字符校验，不合规原位提示「搜索关键词需为 1–100 个字符」，不发送请求。
- 请求参数仅 `q`、`cursor`、`snapshot_token`、`page_size`；响应为列表信封，`total` 直接展示为「共 N 条结果」，翻页携带首次 `snapshot_token`，规则见 §5 与 §11。
- 结果按三类渲染并显示来源标签：主干段落（`kind=paragraph, source=main`）标签「主干段落」、分支段落（`kind=paragraph, source=branch`）标签「分支段落」、评论（`kind=comment`）标签「评论」；`snippet` 按纯文本原样渲染（≤ 200 字符），不解析 HTML。
- 结果链接落点：主干段 → `/p/[slug]`；分支段 → `/projects/[slug]/branches/[branchId]`；评论 → `/projects/[slug]/mrs/[mrId]`；路径段一律 URL 编码。
- 搜索无结果显示「未找到匹配结果」；未登录与不可见均 404 落统一资源不存在页（01-common §8），410 `project_archived` 原位只读提示，400 `invalid_request` / `page_size_exceeded` / `invalid_cursor` 按 §11 处理。
- 搜索关键词同步到当前 URL 的 `q` 查询参数（`history.replaceState`，不触发整页导航）；刷新或带 `?q=` 进入时自动回填并执行一次查询。结果链接带定位锚点：评论 `#comment-<comment_id>`、分支段落 `#paragraph-<paragraph_id>`、主干段落 `#paragraph-<paragraph_id>`。

### 5.4 分支列表、项目设置、新建合并请求与轮次对比

- **分支列表** `/projects/[slug]/branches`：读取 `GET /api/projects/[slug]/branches`（列表信封，翻页规则同 §5，`snapshot_token` 绑定 `branch_list:<projectId>`）与 `GET /api/projects/[slug]`（入口显隐依据 `viewer_roles`）。行展示 `name`、`owner_display_name`、`writable` / `abandoned_mark` 标记与 `latest_mr` 的状态徽章；`latest_mr` 可打开对应的 `/projects/[slug]/mrs/[mr_id]`，`writable` 为真时可打开 `/projects/[slug]/branches/[branch_id]`；`total` 直接展示；搜索框只对当前页已返回条目按分支名做本地过滤，不改变服务端分页与 `total`。空态文案「暂无分支」。
- **项目设置** `/projects/[slug]/settings`：读取 `GET /api/projects/[slug]`，响应 `viewer_roles` 不含 `OWNER` 时 `notFound()`；表单字段为项目名称（1–128 字符、非空白）、项目简介（≤ 512 字符，可清空为 `null`）；`slug` 只读展示、不随请求提交；提交 `PATCH /api/projects/[slug]`，body 严格 `{ name, intro }`，成功以响应 `ProjectOverview` 更新展示并提示「项目信息已保存。」；401 跳登录并回本页，403 / 410 原位提示，400 按字段标红。
- **新建合并请求** `/projects/[slug]/merge-requests/new`：读取 `GET /api/projects/[slug]` 与 `GET /api/projects/[slug]/branches`，候选只取 `writable = true` 的分支；表单只含「来源分支」选择（MVP 请求体严格为 `{ branch_id }`，标题 / 说明 / 指派审稿人不在当前模型内：指派审稿人是创建后主编在裁决区执行的独立动作 T3）；提交 `POST /api/projects/[slug]/merge-requests`，body `{ branch_id }`，成功以响应 `mr_id` 跳 `/projects/[slug]/mrs/[mr_id]`；未选分支原位提示「请选择来源分支」；无候选分支提示「暂无可选分支，请先创建并提交分支内容」；409 `active_mr_exists` 按 §11 文案原位提示。
- **轮次对比** `/projects/[slug]/mrs/[mrId]/rounds`：读取 `GET /api/projects/[slug]/merge-requests/[mrId]/rounds`（只读视图，非列表信封）。按 `round_number` 升序展示轮次时间线与「已作废」标记（`voided`）；默认对比最新两轮：按 `paragraph_id` 对齐，`position` 仅作展示顺序，新增 / 删除 / 内容变化 / 未变化分别标记；仅一轮时展示单轮快照并提示「仅第 1 轮，暂无历史轮次可对比」；无数据时提示「暂无轮次记录」。返回入口指向 MR 详情页。

## 6. 权限变更后的失效

- 权限变更接口返回 `permission_version`（字段落库位置、递增时机与响应范围见 [01-common.md](./01-common.md) §7）。
- 跟踪器由 `createPermissionTracker()`（`app/shared/api/permission.ts`）创建，只记录版本值与监听者，不缓存权限结论；该模块不提供模块级单例，也不得持有跨请求共享状态。
- 客户端会话级实例由 `app/features/auth/api.ts` 提供（`permissionTracker`）；会带回 `permission_version` 的写请求在调用 `apiFetch` 时通过 `permissionTracker` 选项传入，响应体带 `permission_version` 时自动观察；未传该选项时 `apiFetch` 不读写任何跟踪状态。
- `app-nav` 订阅该会话级跟踪器，回调中调用 `router.refresh()` 重新拉取当前页；任一响应若带回新的 `permission_version`（`observe` 返回 `true` 或订阅回调触发；首次观察只记录基线，不触发失效），丢弃本地缓存的资源数据并重新拉取当前页。
- RSC 路径一律不传 `permissionTracker`，也不在服务端读取或写入任何跨请求状态；每次请求只按服务端本次返回的数据渲染。
- 不做前端权限缓存：不允许根据上次角色决定隐藏入口，入口显隐只依据本次响应里实际返回的数据。

## 7. 通知

- 通知条目只展示事件类型对应文案与时间，不展示标题、正文、成员姓名、项目名。
- 条目键集以 [02-backend.md](./02-backend.md) §11.1 为准：`notification_id`、`event_type`、`resource_type`、`resource_id`、`project_id`、`project_slug`、`occurred_at`、`read`、`permanent`；账号级通知的 `project_id` 与 `project_slug` 为 `null`。
- 未读数 `unread_count` 取列表接口顶层字段，与列表同源；不要本地累加。
- 点击通知跳转后若返回 404，提示「内容已不可访问」，不回退到项目首页假装成功。
- 收到的待处理邀请列表与通知列表彼此独立，邀请列表条目不含 token，口径见 §5.2 与 [02-backend.md](./02-backend.md) §11.1。

事件类型到文案（17 个，前端不做权限判断，只做映射）：

| `event_type` | 通知文案 |
|---|---|
| `mr_created` | 有新的合并请求待指派 |
| `reviewer_assigned` | 你被指派审阅一个合并请求 |
| `assignment_rejected` | 审稿人拒绝了指派 |
| `changes_requested` | 你的合并请求被要求修改 |
| `resubmitted` | 合并请求已重新提交 |
| `approved` | 合并请求已通过，待你合并 |
| `conflict_detected` | 合并请求出现冲突 |
| `merged` | 合并请求已合并 |
| `closed_by_owner` | 合并请求已被主编关闭 |
| `withdrawn_by_author` | 合并请求已被发起人撤回 |
| `closed_by_system` | 合并请求因成员变更被系统关闭 |
| `invitation_sent` | 你收到一个项目邀请 |
| `invitation_accepted` | 邀请已被接受 |
| `member_removed` | 你已被移出项目（成员主动退出复用本事件，文案相同） |
| `ownership_transferred` | 项目主编已变更 |
| `collaborator_added` | 你被加入一个合并请求的协作 |
| `collaborator_removed` | 你已被移出该合并请求的协作 |

## 8. 轮次

- 轮次区域提供「仅最新轮次 / 全部历史」开关，默认仅最新轮次。
- 评论列表请求参数与开关一一对应：`scope=latest|all`，缺省 `latest`；`scope=latest` 只返回当前轮次评论，`scope=all` 返回全部轮次评论。
- 每条评论带轮次徽章。
- 作废轮次标注「已作废」，与正常轮次视觉区分。
- `voided` 表示该评论所属轮次是否已作废（`mr_round.voided_at` 非空），只用于标注，不是评论自身状态。
- 评论列表使用标准列表信封分页（`items`、`total`、`next_cursor`、`snapshot_token`），翻页规则见 §5；切换 `scope` 视为一次新的列表查询，不携带旧 `snapshot_token`。
- 对外只展示 `round_number`、`created_at`、`voided`，不展示内部版本值；字段键集以 [02-backend.md](./02-backend.md) §11.1 与服务层投影为单一事实源，前端不补造内部编号。
- 评论与讨论串区块落在 MR 详情页 `/projects/[slug]/mrs/[mrId]`；MR 详情 RSC 并行预取首批评论（`scope=latest`）作为初始 props，避免首屏只剩加载态再发客户端请求；轮次开关默认 `latest`，切换 `scope` 视为一次新的列表查询，丢弃旧分页游标与 `snapshot_token` 后从第一页重新拉取，在途翻页响应在切换 scope / 卸载后必须丢弃（竞态保护）。
- 评论按 `thread_id` 分组：有 `thread_id` 的归入「讨论串」并按最早评论排序，无 `thread_id` 的为一般评论；每条评论展示轮次徽章「第 N 轮」、UTC 时间与正文纯文本，`voided` 为真时标注「已作废」。
- 发表评论表单包含必填「评论正文」与可选「段落 ID」「讨论串 ID」；填 `thread_id` 必须同时填 `paragraph_id`，否则原位提示「填写讨论串 ID 时需同时填写段落 ID」；空正文提示「请填写评论正文」。提交成功后重新从第一页拉取当前 `scope` 的评论。
- 讨论串状态切换入口仅发起人、被指派审稿人、主编可见；协作者不可切换讨论串状态（切换入口不显示，直接调用由服务端按 403 `forbidden` 拒绝，见 [02-backend.md](./02-backend.md) §11、[04-uiux.md](./04-uiux.md) §2.5）。切换按钮文案为「标记已解决」/「重新打开」；写失败除 401 跳登录外，其余（含 403 / 404 / 410）在讨论串原位提示，不跳统一 404 页。
- 轮次对比页 `/projects/[slug]/mrs/[mrId]/rounds` 见 §5.4：只展示 `round_number`、`created_at`、`voided` 与段落快照，不展示内部版本值；对比只按 `paragraph_id` 对齐，不以 `position` 判定段落身份。

## 9. 协作管理

- 入口在 MR 详情「状态条」，仅发起人可见，仅非终态可用。
- 候选只能选同项目有效作者，且不能是发起人、当前审稿人、持 OWNER 的成员。
- 协作者候选来自有效成员列表（字段键集见 [02-backend.md](./02-backend.md) §11.1：`user_id`、`display_name`、`roles`、`joined_at`），候选展示使用 `display_name`，提交仍使用 `user_id`。
- 上限 3 人，达到上限后按钮置灰并提示。
- 移除协作者需二次确认。

## 10. 枚举到文案

接口返回枚举值，前端负责映射。**不要在代码里用中文做判断条件。**

| 枚举 | 文案 |
|---|---|
| `pending_assignment` | 待指派 |
| `in_review_awaiting_reviewer` | 待我审 / 审稿中 |
| `in_review_awaiting_author` | 待我修改 / 等待作者 |
| `approved_pending_merge` | 待合并 / 已通过·待合并 |
| `approved_conflicted` | 有冲突 / 待解冲突 |
| `approved_self` | 自审待合并 |
| `merged` | 已合并 |
| `closed` | 已关闭 |

`close_reason` 文案：`owner_closed`「主编关闭」、`author_withdrawn`「作者撤回」、`system_closed`「系统关闭」。

同一状态在不同身份下的措辞不同（如 `pending_assignment`，主编看到「待指派」，发起人看到「待审」），按 [04-uiux.md](./04-uiux.md) 的状态条文案表取值。

## 11. 错误码处理

| 业务码 | 前端处理 |
|---|---|
| `not_found` | 统一 404 页 |
| `forbidden` | 提示无权，页面不动；写操作因 CSRF 令牌缺失或过期失败时，先重新取会话里的令牌并重试一次，仍失败按无权处理 |
| `unauthenticated` | 跳登录页，登录后回到原路径；不显示「无权」字样；依赖登录的写操作入口未登录同样返回 401，按本行处理 |
| `invalid_credentials` | 登录表单提示「邮箱或密码不正确」，清空密码框、保留邮箱；不做「账号不存在」类区分 |
| `invalid_request` | 按字段标红并展示原因；注册一律提示「该邮箱不可用」，不区分是否已注册 |
| `rate_limited` | 提示「操作过于频繁，请稍后再试」，登录 / 注册按钮进入倒计时禁用；不展示剩余次数，也不展示任何账号信息 |
| `missing_revision` | 提示「页面数据过期，请刷新」并刷新 MR |
| `main_advanced` | 提示「主干已更新，请刷新后重试」，刷新后重置合并按钮 |
| `conflict_detected` | 刷新 MR，跳转冲突页 |
| `invalid_transition` | 提示「该操作已不可执行」并刷新 MR |
| `self_review_no_longer_valid` | 刷新 MR，提示「自审资格已失效」 |
| `assignee_invalid` | 提示「该成员不能作为审稿人」 |
| `active_mr_exists` | 提示「单人项目同时只能有一个未完成请求」 |
| `collaborator_invalid` | 提示具体原因（非作者 / 是审稿人 / 是主编 / 超上限） |
| `invite_invalid` | 统一「链接无效」 |
| `invite_role_invalid` | 提示「邀请角色只能是作者或审稿人」 |
| `transfer_target_invalid` | 提示「交接对象必须是本项目的有效成员，且不能是自己」 |
| `project_archived` | 全站只读提示，写操作入口置灰 |
| `page_size_exceeded` / `invalid_cursor` | 属实现错误，上报并重置为第一页 |

错误提示需带上 `error.requestId`（小字或折叠展示），便于用户报障时定位；不要展示 `error.message` 之外的内部信息。

认证类提示（登录失败、邮箱不可用、限流、会话失效）的措辞以 [04-uiux.md](./04-uiux.md) §3.4 为准；前端不得自行区分账号是否存在，也不得把 `invalid_credentials` 与 `invalid_request` 合并成一个模糊提示——表单层仍需让用户知道是「凭证错」还是「字段不合规」。

写请求统一从会话中取 `X-CSRF-Token` 并随请求头发送；不在 `localStorage`、URL 或日志里保存会话令牌与 CSRF 令牌。

写链路统一约束：所有写请求（MR 动作、评论、讨论串、项目 / 分支 / 成员表单）走同一个 `sendWriteRequest`（CSRF 注入、403 重取会话令牌重试一次、`permission_version` 追踪），不在页面内直连 `apiFetch`；提交用同步 ref 锁防止同一渲染帧双击穿透；合并幂等键在一次合并意图内保持稳定（失败重试不换新 `client_request_id`），成功后重置；二次确认条统一为带 `aria-modal`、自动聚焦确认按钮、Esc 取消、关闭归还焦点的共享组件；登录后回跳 `next` 只接受白名单页面前缀（`/my-projects`、`/notifications`、`/workbench`、`/invitations`、`/projects`、`/p`），拒绝 `/login`、`/register`、`/api/...` 造成循环或非页面路径；`apiFetch` 默认 15 秒超时并响应外部 `AbortSignal`；应用根提供 `app/error.tsx` 错误边界兜底渲染异常（含重试按钮，不向界面展示堆栈）。

错误信封中的 `error.status` 为可选字段，仅 `invalid_transition` 允许携带；已实现：MR 状态机触发时携带当前 MR 状态，非 MR 场景不携带（见 [02-backend.md](./02-backend.md) §11.1）。前端不得依赖该字段渲染状态，只按 `error.code` 处理。

## 12. 自检清单

- [ ] 每个状态 × 每个身份的入口与本文档 §2 表格一致，没有多出来的按钮。
- [ ] 发起人 + 主编时只出现一个「结束合并请求」入口。
- [ ] 404 与 403 的页面表现不同，但 404 不区分原因。
- [ ] 翻页携带 `snapshot_token`，`total` 直接展示。
- [ ] `permission_version` 变化后当前页被重新拉取（会话级 `permissionTracker` 由 `app/features/auth/api.ts` 提供，写请求通过 `apiFetch` 的 `permissionTracker` 选项传入，`app-nav` 订阅后调用 `router.refresh()`，RSC 不传 tracker，见 §6）。
- [ ] 未读数取接口字段，不本地累加。
- [ ] 轮次默认只看最新，作废轮次有标注。
- [ ] 所有判断基于枚举值，不基于中文文案。
- [ ] 自审标记不出现在公开页。
- [ ] 401 统一跳登录页并保留原路径，404 不被翻译成「请先登录」。
- [ ] 登录失败只展示统一提示，前端不区分账号是否存在。
- [ ] 写请求带 `X-CSRF-Token`；令牌缺失时先取会话再重试一次。
- [ ] 全局导航与项目页入口只依据会话状态、路径与响应字段显隐，公开页不出现任何内部入口。
- [ ] 评论默认 `scope=latest`、作废轮次标注「已作废」；公开页按 `position` 升序渲染并过滤空正文，空态为「暂无正文」。

## 13. 反面清单

| 禁止 | 后果 |
|---|---|
| 前端根据角色自行隐藏/显示入口 | 与服务端裁剪不一致，出现「看得见点不了」或「看不见却能访问」 |
| 用中文文案做条件判断 | 改文案即改逻辑 |
| 权限结果做本地缓存 | 角色变更后仍显示旧权限 |
| 自己拼游标或忽略 `snapshot_token` | 翻页重复或漏项 |
| 为 403 单独做页面 | 泄露资源存在性 |
| 在公开页显示状态条或自审标记 | 泄露团队内部流程 |
| 审稿工作台按「是否审稿人角色」渲染 | 应指派关系过滤，否则会看到不该审的 MR |
| 把 404 改写成「请先登录」 | 泄露资源是否存在，且与 01 §8 的 401/404 边界冲突 |
| 把会话令牌或 CSRF 令牌放进 `localStorage` | XSS 可直接接管会话 |
