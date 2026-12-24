# 02 后端开发文档

本文档只讲「怎么落」。与 [01-common.md](./01-common.md) 冲突时，以公共契约为准。

## 1. 职责边界

后端负责四件事，其余不属于本文档范围：

1. **可见性**：任何返回数据的接口，先算可见集合再返回，不存在「先查出来再让前端隐藏」。
2. **状态机**：22 条转移（T1–T21 + T16a）与 2 个非迁移事件（N1 / N2）的守卫、副作用、通知，全部在服务端判定。
3. **一致性与并发**：合并、邀请兑换、成员移除三条写链路必须原子。
4. **认证与会话**：邮箱 + 密码、服务端会话、CSRF、认证接口限流，规则见本文档 §14；认证只回答「你是谁」，不参与 MR 状态机。

## 2. 参考数据模型

字段以 [01-common.md](./01-common.md) 的命名约定与本节的契约为准；表结构是参考实现，允许调整，但约束不能丢。

| 表 | 关键列 | 约束与索引 |
|---|---|---|
| `users` | `id`、`email`、`email_normalized`、`password_hash`、`email_verified_at`、`display_name`、`permission_version`、`created_at`、`updated_at` | `email_normalized` 唯一；`display_name` NOT NULL，来源见 §14.1；`password_hash` 只存 Argon2id 结果，禁止明文或可逆，已收紧 NOT NULL，必填与哨兵口径见 §14.2；`permission_version` integer NOT NULL DEFAULT `1`，递增时机与返回口径见 [01-common.md](./01-common.md) §7，递增原语为单条条件 UPDATE + RETURNING，禁止先读后写 |
| `sessions` | `id`、`user_id`、`token_hash`、`csrf_token_hash`、`created_at`、`last_seen_at`、`expires_at`、`revoked_at` | `token_hash` 唯一；索引 `(user_id, revoked_at)`；过期与撤销保留行用于审计，不物理删除；时间列只用 `created_at`（命名与 [07-engineering-standards.md](./07-engineering-standards.md) §8.1 一致），`last_seen_at` 只记审计时刻、不参与有效期计算 |
| `project` | `id`、`slug`、`name`、`intro`、`archived_at`、`main_revision_seq`、`main_revision_token`、`updated_at` | `slug` 唯一；`updated_at` 不含分支活动 |
| `project_member` | `project_id`、`user_id`、`role`、`joined_at`、`removed_at` | 唯一 `(project_id, user_id, role)`；角色可叠加即多行 |
| `invitation` | `id`、`project_id`、`token_hash`、`invitee_identity_type`、`normalized_value`、`role`、`expires_at`、`used_at`、`revoked_at` | `token_hash` 唯一；`role` 仅 author / reviewer；索引 `(invitee_identity_type, normalized_value, expires_at, id)` 与 `(project_id, expires_at, id)` 服务收到 / 发出的待处理邀请分页 |
| `branch` | `id`、`project_id`、`owner_id`、`name`、`abandoned_mark` | 所有者离开后置 `abandoned_mark`；索引 `(project_id, created_at, id)` 服务列表分页 |
| `branch_commit` | `id`、`branch_id`、`seq`、`content_hash`、`created_at` | `(branch_id, seq)` 唯一 |
| `paragraph` | `id`、`project_id`、`tombstoned_at` | ID 不回收；删除打 tombstone；正文与顺序见 §2.1 |
| `paragraph_versions` | `id`、`project_id`、`paragraph_id`、`source_type`、`source_id`、`position`、`content`、`content_hash`、`is_tombstone`、`created_at` | 唯一 `(project_id, source_type, source_id, paragraph_id)`、`(project_id, source_type, source_id, position)`；只追加，禁 UPDATE / DELETE；见 §2.1 |
| `main_revision` | `project_id`、`seq`、`token`、`version_no`、`created_at` | `(project_id, seq)` 唯一；`token` 唯一；`version_no` 连续且等于 `seq`；正文快照见 §2.1 |
| `mr` | `id`、`project_id`、`author_id`、`assignee_id`、`branch_id`、`status`、`round_number`、`approved_base_token`、`was_self_review`、`close_reason`、`merge_snapshot`、`created_at`、`updated_at` | 索引 `(project_id, status)`、`(assignee_id, status)`、`(author_id, status)` |
| `mr_collaborator` | `mr_id`、`user_id` | 唯一 `(mr_id, user_id)`；上限 3 |
| `mr_round` | `id`、`mr_id`、`round_number`、`base_revision_internal`、`head_revision_internal`、`created_at`、`voided_at`、`voided_by_event` | 唯一 `(mr_id, round_number)` |
| `comment` | `id`、`mr_id`、`round_number`、`paragraph_id`、`author_id`、`thread_id`、`body` | 绑定当前轮次写入，历史轮次只读；行内评论（`paragraph_id` 非空）无 `thread_id` 时自动创建 `open` 讨论串；MR 级评论 `paragraph_id` 与 `thread_id` 均为 NULL；索引 `(mr_id, created_at, id)` 与 `(mr_id, round_number, created_at, id)` 服务分页与按轮次过滤，`body` 建 `gin_trgm_ops` 索引服务搜索 |
| `thread` | `id`、`mr_id`、`paragraph_id`、`status` | `status` 仅 `open` / `resolved`；行内评论无 `thread_id` 时自动创建 `open` 讨论串 |
| `notification` | `id`、`user_id`、`project_id`、`event_type`、`resource_type`、`resource_id`、`occurred_at`、`read`、`permanent` | `resource_type` 取值域仅 `merge_request` / `project` / `invitation`，不得新增取值；索引 `(user_id, occurred_at, id)` 服务倒序分页、`(user_id, read)` 服务未读过滤 |
| `notification_outbox` | `id`、`op_id`、`payload`、`attempts`、`claimed_at`、`delivered_at`、`dead_at` | `op_id` 唯一，幂等作用域见 §6；投递成功写 `delivered_at`（不删行），保留 24 小时供命令重放与排障后清理；`dead_at` 行保留 7 天后清理；索引 `(created_at)` 部分索引 `WHERE delivered_at IS NULL AND dead_at IS NULL` 供领取查询 |
| `merge_idempotency` | `mr_id`、`client_request_id`、`result_json`、`created_at` | 唯一 `(mr_id, client_request_id)`；保留 24 小时 |

### 2.1 内容模型

§2 里的 `paragraph`、`branch_commit`、`main_revision` 三张表只存指针：`paragraph` 存身份、`branch_commit` 存聚合哈希、`main_revision` 存版本标识，正文、顺序、内容哈希没有落点。缺这一层，T7 / T8 的段落交集算不出来，§9 冲突面板的 `main_content` / `branch_content` 取不到值，公开页正文无法渲染。本节只补这一层，不改既有表名与既有字段语义；新增表按 [07-engineering-standards.md](./07-engineering-standards.md) §8.1 用复数 snake_case，既有表名沿用 §2 的单数写法，两者不一致不作为既有表改名依据。

#### 2.1.1 表 `paragraph_versions`

| 列 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | 不透明 ID |
| `project_id` | text | NOT NULL，FK → `project.id` | 归属列；所有查询必须带它 |
| `paragraph_id` | text | NOT NULL，FK → `paragraph.id` | 段落身份，跨版本稳定 |
| `source_type` | text | NOT NULL，CHECK ∈ {`branch_commit`, `main_revision`} | 来源类型，仅这两个取值 |
| `source_id` | text | NOT NULL | 来源 ID，取值规范见 2.1.2 |
| `position` | integer | NOT NULL，CHECK ≥ 0 | 同源内顺序，从 0 连续递增 |
| `content` | text | NOT NULL | 段落正文；tombstone 行写空串 |
| `content_hash` | text | NOT NULL | 按 2.1.3 计算；tombstone 行固定为空串的哈希 |
| `is_tombstone` | boolean | NOT NULL DEFAULT false | 该来源内该段落已被删除 |
| `created_at` | timestamptz | NOT NULL DEFAULT now() | UTC 写入时刻 |

唯一索引与外键索引：

| 索引 | 列 | 用途 |
|---|---|---|
| `paragraph_versions_source_paragraph_uq` | UNIQUE (`project_id`, `source_type`, `source_id`, `paragraph_id`) | 同一项目内同一来源同一段落只允许一行，重复写入被拒 |
| `paragraph_versions_source_position_uq` | UNIQUE (`project_id`, `source_type`, `source_id`, `position`) | 同一项目内同源 `position` 不重复 |
| `paragraph_versions_paragraph_idx` | (`paragraph_id`, `source_type`, `source_id`) | 按段落找版本；同时覆盖 `paragraph_id` 外键 |
| `paragraph_versions_content_trgm_idx` | GIN (`content` `gin_trgm_ops`) | 项目内搜索 `ILIKE '%q%'` 走 trigram 索引避免全表扫描；依赖迁移启用 `pg_trgm` 扩展 |

- 两张唯一索引都必须包含 `project_id`：`source_id` 是项目内作用域（2.1.2 中主干 `source_id` 为项目内 `seq` 的十进制串，每个项目从 1 开始），跨项目必然出现同值；不含 `project_id` 会让两个项目各自的第一版主干 `source_id = '1'` 撞键，阻断第二个项目的写入。
- `project_id`、`paragraph_id` 两个外键列各有一条以自己打头的索引，满足 07 §8.1「FK 列必须建索引」。不另建 `(project_id, source_type, source_id)` 或 `(source_type, source_id)` 单列索引：`paragraph_versions_source_position_uq` 的最左前缀已覆盖按来源取全量且有序的查询，原先同列的 `paragraph_versions_source_order_idx` 属冗余写放大已删除。
- 本表既不允许软删也不允许物理删（2.1.6），因此唯一索引不附加删除标记，不适用 07 §8.1 的软删唯一索引规则。
- `source_id` 是多态引用（`branch_commit.id` 或主干 `seq`），不是单列 FK，因此不建外键约束。完整性由三重措施保证：写入只在 2.1.5 的两条路径内与来源行同事务完成；来源行只追加不删除（2.1.6），不存在悬挂窗口；孤立引用以 05 §3.2 C1 的断言与巡检 SQL 兜底。
- 跨项目保护：`paragraph_id` 单列外键只保证段落存在，不保证段落与 `project_id` 同项目。实现采用数据库级触发器而非复合外键：`BEFORE INSERT` 触发器 `paragraph_versions_project_guard` 校验 `paragraphs.project_id = paragraph_versions.project_id`，不一致时抛 SQLSTATE `23503`（约束名 `paragraph_versions_paragraph_project_fk`），对应 05 §3.2 C1 的同项目断言。

#### 2.1.2 来源 ID 取值规范

| `source_type` | `source_id` 取值 | 定位方式 |
|---|---|---|
| `main_revision` | 主干 `seq` 的十进制字符串 | 主键 `(project_id, seq)` |
| `branch_commit` | `branch_commit.id` 原样 | 主键 |

- 与 `mr_round.base_revision_internal` / `head_revision_internal` 同口径：前者写主干 `seq`，后者写 `branch_commit.id`。本节只给这两个字段补取值定义，不改变其语义；轮次行因此可直接定位评审依据的两份快照，不新增同义字段。
- 主干侧用内部 `seq` 而非对外 `token`：01 §7 要求 `seq` 内部、`token` 对外做 CAS，两者不混用；`token → seq` 的解析走 §2 声明的 `main_revision.token` 唯一索引，用于把 `approved_base_token` 还原成 base 快照。
- **分支头提交读取原语（已实现）**：`server/repositories/branch-commits.ts` 导出 `getBranchHeadCommitId(executor, branchId)`（仅取 `id` 白名单、按 `seq` 降序取最新、无提交返回 `null`），经 `server/repositories/index.ts` 导出；`server/services/commands/mr/context.ts`、`merge-content.ts`、`server/services/branches.ts`（复用 `getLatestBranchCommit`）与 `server/services/conflicts.ts` 已收敛到仓储原语，不再直查 `branch_commit`。

#### 2.1.3 内容哈希

- `content_hash` = `lower(hex(sha256(bytes)))`，输入是 `content` 的 UTF-8 字节；写入前把 `\r\n` 与 `\r` 统一为 `\n`，不做其它归一化（不折叠空白、不做 Unicode 归一化、不裁剪首尾空白）。算法与归一化规则集中在配置层，出现第二套即视为缺陷。
- 聚合哈希：按 `position` 升序取该来源全部行，把 `paragraph_id:is_tombstone:content_hash` 用 `\n` 连接后再取 SHA-256，空快照取空串的 SHA-256。`branch_commit.content_hash` 持久化该值；`main_revision` 不新增聚合哈希列，需要时按同法现算，避免与 `paragraph_versions` 形成第二份事实源。
- 冲突判定比较的是 `(is_tombstone, content_hash)` 二元组，不是单独的 `content_hash`：否则「删除」与「空正文」被判成相同，T7 会放过「一侧删除、另一侧改成空段」的真实冲突。

#### 2.1.4 顺序

- 同一来源的 `position` 必须是从 0 开始、连续、无重复的整数序列，长度等于该快照行数。写入方在插入前重排，不保留空洞。
- 公开页、§9 冲突面板、主干段落快照投影一律按 `position` 升序渲染；tombstone 行占 position 但不渲染（2.1.6）。
- 改序不是 UPDATE：`position` 变化只能通过写入新快照表达（新 `branch_commit` 或新 `main_revision`），旧快照的 `position` 永久不变。

#### 2.1.5 写入路径

只有两条写路径。两条都必须在**同一事务**内先写来源行、再批量写内容行；「批量」指单条 `INSERT … VALUES (…),(…)` 或 `COPY`，禁止逐段循环插入（07 §8.2 禁 N+1）。

| 路径 | 事务内顺序 |
|---|---|
| 分支提交 | ① 新段落先在同一事务插入 `paragraph` 行，取得新 `id`（ID 不回收）→ ② 读上一条 `branch_commit` 的内容行作基线（分支尚无提交时取该提交到达时的主干头，无主干则空快照）→ ③ 套用本次变更得到新快照 → ④ 插入 `branch_commit`（`seq` = 上一条 +1，`content_hash` = 聚合哈希）→ ⑤ 批量插入 `paragraph_versions`（`source_type = branch_commit`，`source_id` = 新 `id`） |
| 合并（T10 / T11） | 取锁与状态复检按 §5 ② ③ 执行，本节的写入顺序接在其后：① 取 base / current / head 三份快照 → ② 复算冲突集（2.1.7）→ ③ 计算合并结果快照 → ④ 插入 `main_revision`（`seq` = 当前 +1，`version_no` = 同值，`token` 新生成）→ ⑤ 批量插入内容行（`source_type = main_revision`，`source_id` = 新 `seq`）→ ⑥ 按新快照批量更新 `paragraph.tombstoned_at` → ⑦ 更新 `project` 主干指针、MR 状态、`merge_snapshot`、outbox（§6 同事务） |

- 分支快照是该分支的全量快照，不是相对上一次提交的增量：每次提交都写该分支当前全部段落（含 tombstone 行），这样 head 快照可独立渲染、可独立算聚合哈希。分支的基线内容随首个提交固化在快照里，此后基线一律读上一条 `branch_commit`，不回查主干，也不新增基线字段。
- 分支快照与主干快照的 `paragraph_id` 集合都只增不减：删除只写 tombstone 行，不删行（2.1.6）。
- 主干版本同样是全量快照：包含该项目当前主干中的全部段落（含 tombstone 行），且新版本的 `paragraph_id` 集合 ⊇ 上一版本；行集合只随合并新增段落扩大，不缩小。未合并的分支段落不属于主干快照。
- `merge_snapshot` 只存幂等重放需要的版本标识与计数，不存段落正文；正文只存在于 `paragraph_versions`，禁止第二份。
- 合并结果快照按下述规则计算，同一函数供 T7 / T8 / T10 / T11 复用：
  1. 以 head 的段落顺序为骨架，`position` 暂取 head 的 `position`。
  2. 落在分支侧变更集内的段落，取 head 的 `content` 与 `is_tombstone`。
  3. 不在分支侧变更集内、且存在于 current 的段落，取 current 的 `content` 与 `is_tombstone`，避免把主干在评审期间推进的内容回滚。
  4. 仅存在于 current、不在 head 的段落（主干在分支创建后新增），插到「current 中紧邻其前、且存在于 head 的段落」之后；没有这样的锚点则置于开头；同一锚点多条按 current 的 `position` 升序。
  5. 按上述结果从 0 重排 `position` 后写入新版本。

#### 2.1.6 不可变、墓碑与段落身份

| 规则 | 内容 |
|---|---|
| 只追加 | `paragraph_versions`、`branch_commit`、`main_revision` 三张表只允许 INSERT。加固要求：应用角色只授 `SELECT` / `INSERT`，迁移内显式 `REVOKE UPDATE, DELETE`，并加 `BEFORE UPDATE OR DELETE` 触发器抛异常。**当前状态**：迁移 `0003_content_guards.sql` 已对 `paragraph_versions` 生效；`branch_commit` 与 `main_revision` 因现有测试夹具需要清理数据，尚未加触发器与权限收回，列为后续项，落地前不得声称三表加固已完成。 |
| 版本不可变 | 已写入的来源行及其内容行一律不可改；改内容、改顺序、撤销，都通过写入新版本表达。 |
| 段落身份 | `paragraph.id` 生成后永不删除、永不复用；`paragraph` 表只更新 `tombstoned_at`，不删行。 |
| tombstone | 分支内删除段落，该分支新提交写 `is_tombstone = true`、`content = ''`、保留 `position`；主干内删除同理，随合并写入新版本。 |
| `tombstoned_at` | 是「当前主干快照中该段落是否被删除」的派生列：合并写新版本时按新快照批量置位或清空。历史版本的删除状态只存在于 `paragraph_versions` 的行里，不由该列承载。 |
| 恢复 | 恢复被删段落不新建 `paragraph_id`，仍用原 ID 写入 `is_tombstone = false` 的新版本，这不构成 ID 复用；该恢复属分支侧变更，按 2.1.7 与主干删除求交集，命中即冲突。 |
| 对外 | tombstone 段落不得出现在公开页与主干段落快照投影；历史版本内容照旧可读。投影键集一律按 §9 白名单执行，本节不新增任何对外键。 |

#### 2.1.7 冲突计算的输入

T7 与 T8 共用同一个函数，输入是三个快照，不是两个；T8 批量复算对每条 MR 各自取 base，同源同函数。

| 输入 | 来源 |
|---|---|
| base | T7：`mr.approved_base_token` 非 NULL 时 → `main_revision.token` 唯一索引 → `seq` → 该版本内容行；`approved_base_token` 为 NULL 时取当前轮 `mr_round.base_revision_internal`（主干 `seq`）→ 该版本内容行；两者都缺失时退回当前主干快照（current）。T8 / T10 / T11：base 只来自 `mr.approved_base_token` |
| current | `project.main_revision_seq` → 该版本内容行 |
| head | MR 关联分支的头 `branch_commit.id` → 该提交内容行 |

- 段落键 `key(p) = (is_tombstone, content_hash)`；某快照中不存在该段落时取 tombstone 行的键（`is_tombstone = true`、`content_hash` 为空串的 SHA-256），与 tombstone 同义，保证「从未存在」与「已删除」在比较中不可区分。
- 主干侧变更集 `mainChangedParagraphIds = { p : key_current(p) ≠ key_base(p) }`；分支侧变更集 `branchChangedParagraphIds = { p : key_head(p) ≠ key_base(p) }`。
- 冲突集 = `mainChangedParagraphIds ∩ branchChangedParagraphIds`。**交集取自两侧变更集，不是两份快照的共有段落集**：按共有段落算会把「分支改动、主干未动」的段落判成冲突，T7 将拦下所有正常通过。
- T7 的 base 兜底：`approved_base_token` 为 NULL 且轮次行 `base_revision_internal` 也缺失时，base 退回当前主干快照（current），`probe.baseToken` 记为当前主干 token；该口径只让分支侧变更参与交集，避免把全部既有主干段落误判为改动。
- **冲突面板展示基线口径**：冲突面板计算 `conflict_segments` 时，base 优先取 MR 当前轮次 `mr_round.base_revision_internal` 对应的主干快照（若存在），否则取 `approved_base_token` 对应的主干快照。原因：T7 直接冲突时会把 `approved_base_token` 写成当前主干 token，面板若只取 `approved_base_token` 会得到 base 与 current 相同的空交集。**已实现**：`server/services/conflicts.ts` 的 `loadBaseSnapshot` 已按本口径实现——优先读取当前轮次 `base_revision_internal`（解析为主干 `seq`），缺失或为空时回落 `approved_base_token`；并有测试覆盖。
- `approved_base_token` 为 NULL 的 MR：T8 候选谓词直接排除（`approved_base_token IS NOT NULL`），T8 命中返回 `invalid_transition`；T10 / T11 合并返回 409 `invalid_transition`（不在冲突计算中放行）。
- 批量复算允许按 `(project_id, source_type, source_id)` 一次取多份快照，但禁止把同一份 current 当作所有 MR 的 base。

#### 2.1.8 查询路径

| 场景 | 查询 | 要求 |
|---|---|---|
| 公开页 | `WHERE project_id = $1 AND source_type = 'main_revision' AND source_id = $2 AND is_tombstone = false ORDER BY position` | 只读当前主干版本；`ETag = main_revision_token`（§10） |
| 主干段落快照投影 | 同上，键集按 §9 白名单裁剪 | 不 join 历史版本 |
| 冲突面板 | 按 base / current / head 一次批量取全量（`listBySources`），在服务层求变更集 | 单次查询，禁止逐段查库或按来源串行查询 |
| 冲突面板内容 | `main_content` 取 current 行、`branch_content` 取 head 行，按 `paragraph_id` 在内存对齐 | 禁止按段循环查询 |
| 主干历史列表 | 只取 `main_revision` 行，不取内容行 | 列表不带正文；单版本正文与 diff 按需二次取（用公开页同款查询各取一次该版本全量内容），禁止为列表里每个版本各取一次内容 |
| 按段落找版本 | `WHERE paragraph_id = $1 AND source_type = $2 ORDER BY source_id` | 评论锚点、冲突定位 |

- 所有查询显式列名，禁止 `SELECT *`（07 §8.2）；单次渲染的查询次数为常数，不随段落数增长。
- 聚合哈希只用于「有无变化」的快速比较，段落级判断必须落到内容行；禁止用 `branch_commit.content_hash` 直接判某段落是否冲突。
- 所有查询谓词必须从 `project_id` 起，与 2.1.1 两张唯一索引的前缀 `(project_id, source_type, source_id)` 对齐：`source_id` 只在项目内唯一（2.1.2），跨项目同值合法，禁止只按 `(source_type, source_id)` 过滤或定位快照。

#### 2.1.9 迁移

- 纯新增表与索引，不改既有表字段；`main_revision.token` 的唯一索引已在 §2 声明，本次不新增。
- 迁移脚本单独 PR，附执行计划（07 §8.3）；先建表与索引，再上线写入路径，最后切读，顺序为 expand → migrate → contract。
- 存量数据：`paragraph_versions` 上线前没有正文，首批主干版本由上线后第一次合并写入完整快照；上线前已存在的 `main_revision` 行按空快照处理，公开页在那之前渲染为空。该状态必须在上线清单里显式确认，禁止为凑内容临时拼一份「无正文版本」入库。
- 回填不在本次范围。若将来出现真实正文数据，回填另建迁移并单独评审。

## 3. 状态转移落地

每条转移都要有守卫，守卫不满足直接拒绝，不允许「先改状态再校验」。

| # | 守卫 | 副作用 | 通知 |
|---|---|---|---|
| T1 | 成员 ≥ 2；请求者是项目成员；单人项目已存在未结 MR 时拒绝（`active_mr_exists`） | 建 MR，`round_number = 1` | `mr_created` → 主编 |
| T2 | 成员数 = 1 且请求者 = 唯一成员 | 建 MR，进入 `approved_self`，写 `approved_base_token`，`was_self_review = true` | 无 |
| T3 | 主编；状态 = `pending_assignment`；候选 ≠ 发起人、∉ 协作者、是有效成员 | 写 `assignee_id` | `reviewer_assigned` → 审稿人 |
| T4 | 请求者 = `assignee_id`；状态 = `in_review_awaiting_reviewer` | 清 `assignee_id`；该指派通知失效 | `assignment_rejected` → 主编 |
| T5 | 请求者 = `assignee_id` | 无 | `changes_requested` → 发起人 |
| T6 | 请求者 = `author_id`；状态 = `in_review_awaiting_author` | `round_number + 1`，新建轮次 | `resubmitted` → 审稿人 |
| T7 | 请求者 = `assignee_id`；**主干行锁内**复算交集 | 记录 `approved_base_token`；有交集落 `approved_conflicted` | 无交集发 `approved`；有交集发 `conflict_detected` |
| T8 | 系统触发；候选 = `status='approved_pending_merge' AND approved_base_token IS NOT NULL AND approved_base_token <> 当前主干 token` | 逐条复算交集：有交集迁 `approved_conflicted`；无交集只刷 `approved_base_token`，状态与轮次不动 | 有交集才发 `conflict_detected` |
| T9 | 请求者 = `author_id`；状态 = `approved_conflicted` | `round_number + 1`，作废已通过（`voided_by_event = T9`），清 `approved_base_token` | `resubmitted` → 审稿人；`conflict_detected` 失效 |
| T10 | 主编；状态 = `approved_pending_merge`；走本文档 §5 合并流程 | 写主干、生成版本、`status = merged`、`merge_snapshot` | `merged` → 发起人 + 审稿人 |
| T11 | 主编；状态 = `approved_self` | 同上 | 无 |
| T12 | 主编；非终态 | `status = closed`、`close_reason = owner_closed` | `closed_by_owner` |
| T13 | 请求者 = `author_id`；状态在 T13 集合内 | `status = closed`、`close_reason = author_withdrawn` | `withdrawn_by_author` |
| T14 | 主编；状态 ∈ {待我审, 待我修改}；**请求者 ≠ `author_id`** | 清 `assignee_id`，轮次不变 | 原指派通知失效 |
| T15 | 主编；同 T14；新候选合法；**请求者 ≠ `author_id`** | 原子替换 `assignee_id` | 原审稿人的 `reviewer_assigned` 失效；新审稿人收 `reviewer_assigned` |
| T16 | 主编；状态 ∈ {`approved_pending_merge`, `approved_conflicted`} | `round_number + 1`，作废（`T16`），清锚点 | `changes_requested` → 仅发起人；审稿人无通知 |
| T16a | 系统；成员数 > 1 | `round_number + 1`，`was_self_review = true`，清锚点 | `mr_created` → 主编，排除操作者本人 |
| T17 | 系统；发起人被移除或退出，或项目归档 | `status = closed`、`system_closed` | 主编聚合 1 条 + 当事人账号级 1 条 |
| T18 | 系统；审稿人被移除或退出 | 已通过态时 `round_number + 1` 并作废（`T18`）；一律清锚点、清 `assignee_id` | `assignment_rejected` → 主编（复用，语义为需重新指派） |
| T19 | 系统；成员数 = 1 且发起人 = 唯一成员 | 进入 `approved_self`，写锚点，`was_self_review = true` | 无 |
| T20 | 主编；目标为另一有效成员 | OWNER 原子转移（旧主编失 OWNER，若再无其他角色则不再是有效成员）；移除新主编在项目内 MR 的协作者身份；交接撤销旧主编 OWNER 后，若旧主编是任一未结 MR 的被指派审稿人，按 T18 处理（清 `assignee_id`；已通过态时轮次 +1 并作废旧轮次、清锚点；按 T18 既有事件通知主编），以维持不变量 1；不触发 T17 / T16a / T19 / T21，不给旧主编分支打「作者已离开」标记 | `ownership_transferred` |
| T21 | 系统；成员数 = 1 且存在 ≥ 2 条未结 MR | 候选 = 未结 MR 中 `author_id` = 唯一成员的子集；该子集最早一条（`created_at` 升序，同刻按 id 字典序）走 T19，其余未结 MR（含 `author_id` ≠ 唯一成员的）走 T17 | `closed_by_system` → 主编聚合 1 条 |

**T7 直接冲突时的 base 口径**：T7 无论有无交集都把锚点 `approved_base_token` 写为当前主干 token；`approved_conflicted` 状态下冲突面板的展示基线不得只取 `approved_base_token`，按 §2.1.7 的冲突面板口径取当前轮次 `base_revision_internal`（若存在），否则取 `approved_base_token`。**已实现**：`server/services/conflicts.ts` 的 `loadBaseSnapshot` 已优先读取当前轮次 `base_revision_internal`，缺失时回落 `approved_base_token`（见 §2.1.7）。

**T14 / T15 的额外守卫容易被漏**：主编若同时是发起人，不得撤销或改派自己的审稿人。这是防止绕过评审。

**创建 MR 的签名口径**：命令服务 `createMr(actorId, projectId, mrId, input, deps)` 与其它 MR 命令保持同形，但 T1 / T2 期间新 MR 尚不存在，`mrId` 形参不参与业务（调用方传 `null`，传入其它值也被忽略），真实 `mrId` 由服务端生成；创建接口不接受客户端 `mr_id`，也不得用它做幂等或寻址。

**T20 交接后的旧主编处置**：旧主编的 OWNER 成员行被写入 `removed_at`，立即失去 OWNER 角色；若旧主编还持有 AUTHOR / REVIEWER 等其他角色，则仍是有效成员，否则不再是有效成员。交接撤销旧主编 OWNER 后，若旧主编是任一未结 MR 的被指派审稿人，按 T18 处理：清 `assignee_id`；已通过态（`approved_pending_merge` / `approved_conflicted`）时轮次 +1 并作废旧轮次、清锚点；按 T18 既有事件（`assignment_rejected`）通知主编。该处置用于维持不变量 1。其余 T17 / T16a / T19 / T21 重算不因交接触发；除上述 T18 处置外不关闭或改写其他 MR，也不给旧主编分支打「作者已离开」标记（分支标记仅在成员移除 / 退出链路处理，见 §8）。已实现：领域层 `planPreviousOwnerUnassignments` 产出该 T18 决策，`transfer-ownership.ts` 在交接同一事务内落库并投递通知。

### 3.1 项目与分支写链路（非状态机）

本小节覆盖项目创建、项目设置更新、分支创建、分支提交四条写链路；它们不进入 MR 状态机，不新增状态、转移与通知事件，错误码只复用 [01-common.md](./01-common.md) §8 的既有业务码。写入口 400 / 401 / 403 / 404 / 410 的先后顺序按 [01-common.md](./01-common.md) §8 执行。

分支创建守卫顺序固定为：非成员（含已移除者与仅持 `READER` 行，按无角色处理）404 `not_found` → 项目已归档 410 `project_archived` → 角色不足（有效角色并集不含 `OWNER` 与 `AUTHOR`）403 `forbidden`。分支提交守卫顺序固定为：不可见 404 `not_found` → 项目已归档 410 `project_archived` → 可见但非所有者 403 `forbidden`（与 [01-common.md](./01-common.md) §8「先可见性后状态」一致）。分支提交在当前事务内**先分配新段落 ID 并写入 `paragraph` 表，再读基线构建快照**，顺序与 §2.1.5 分支提交路径一致。

| 能力 | 守卫 | 副作用 | 通知 |
|---|---|---|---|
| 创建项目 `POST /api/projects` | 任意已登录用户（未登录入口 401 `unauthenticated`，先于 CSRF 403）；请求体严格为 `{ slug, name, intro? }`：`slug` 长度 1–64，仅小写字母、数字与连字符 `-`，不得以连字符开头或结尾；`name` 长度 1–128 且非空白；`intro` 可省略，提供时为字符串且长度 ≤ 512，缺省落库 `null`；`slug` 已被占用（唯一键冲突）返 400 `invalid_request` | 同一事务内插入 `project` 行（`main_revision_seq = 0`，`main_revision_token` 由服务端生成非空不透明随机串）、写入创建者的 `OWNER` 有效成员行（`removed_at IS NULL`），并递增创建者的 `users.permission_version`（口径见 [01-common.md](./01-common.md) §7）；不引入站点管理员角色 | 无 |
| 更新项目设置 `PATCH /api/projects/[slug]` | 已登录（未登录入口 401 `unauthenticated`，先于 CSRF 403）；请求体严格为 `{ name, intro }`：`name` 长度 1–128 且非空白；`intro` 为字符串（长度 ≤ 512）或 `null`，不提供 `slug` 等未知字段（严格对象，多字段/缺字段按 400 `invalid_request`）；项目不存在返 404 `not_found`；请求者有效角色并集不含 `OWNER`（单人特例按 [01-common.md](./01-common.md) §3 求值）返 403 `forbidden`；项目已归档返 410 `project_archived`；`slug` 不可修改 | 同一事务内先取项目行锁（与其它项目写链路锁序一致，并发更新串行化）→ 校验角色与归档 → 更新 `project.name`、`project.intro`、`project.updated_at`（当前时刻）；不改 `main_revision_seq` / `main_revision_token`、不改成员关系、不递增 `permission_version`、不写通知与 outbox | 无 |
| 创建分支 `POST /api/projects/[slug]/branches` | 已登录；请求体严格为 `{ name }`：长度 1–128，禁控制字符；请求者是项目有效成员（非成员、已移除者与仅持 `READER` 行按无角色处理，返 404 `not_found`）；项目已归档返 410 `project_archived`；请求者有效角色并集需包含 `OWNER` 或 `AUTHOR`（单人特例按 [01-common.md](./01-common.md) §3 求值），否则返 403 `forbidden`；同项目内分支名允许重名，不设唯一约束 | 插入 `branch` 行：`owner_id = 请求者`、`abandoned_mark = false` | 无 |
| 分支提交 `POST /api/projects/[slug]/branches/[branchId]/commits` | 已登录；仅分支所有者可写：项目或分支不可见（按 [01-common.md](./01-common.md) §5 分支内容可见性裁决）返 404 `not_found`；项目已归档返 410 `project_archived`；可见但非所有者（含主编对他人分支、协作者、被指派审稿人）返 403 `forbidden`；请求体严格为 `{ paragraphs: [{ paragraph_id: string \| null, content: string }] }`：`paragraph_id = null` 表示新段落，由服务端分配不复用 ID；数组顺序即 `position 0..n-1`；同一请求内非空 `paragraph_id` 不得重复，且必须存在于基线快照，否则返 400 `invalid_request`；被省略的基线段落视为删除，按基线 `position` 升序追加为 tombstone（`is_tombstone = true`、`content = ''`、`position` 接在数组之后连续编号） | 同一事务内按 §2.1.5 分支提交路径执行：先分配新段落 ID 并插入 `paragraph` 行取得新 ID → 读基线（上一 `branch_commit` 快照；无提交时取到达时主干头快照，主干 `seq = 0` 取空快照）→ 应用变更并用领域 `buildBranchSnapshot` / `aggregateContentHash` 计算新快照 → 插入 `branch_commit`（`seq` = 该分支上一条 + 1，`content_hash` = 聚合哈希）→ 批量写入 `paragraph_versions`（`source_type = branch_commit`，`source_id = 新 commit id`）。写入正文前按 §2.1.3 统一换行。事务先取项目行锁再锁分支行，保证并发提交 `seq` 不重复；旧快照与旧内容行不可变（§2.1.6） | 无 |

请求与成功响应形状（HTTP JSON，snake_case；错误信封见 [01-common.md](./01-common.md) §7）：

| 端点 | 请求体 | 成功响应（200） |
|---|---|---|
| `POST /api/projects` | `{ slug, name, intro? }`（`slug` 长度 1–64，仅小写字母、数字与连字符 `-`，首尾不得为 `-`；`slug` 冲突返 400 `invalid_request`） | `{ project_id, slug, name, intro, role, main_revision_seq, main_revision_token, permission_version }`，`role` 恒为 `OWNER`，`main_revision_seq` 恒为 `0`，`permission_version` 为创建者变更后的最新值 |
| `PATCH /api/projects/[slug]` | `{ name, intro }`（`name` 长度 1–128 非空白；`intro` 为字符串 ≤ 512 或 `null`；`slug` 不可改） | `ProjectOverview`：`{ slug, name, intro, archived, read_only, viewer_roles }`，与读项目基本信息同形 |
| `POST /api/projects/[slug]/branches` | `{ name }` | `{ branch_id, project_id, name, owner_id, abandoned_mark }`，`abandoned_mark` 恒为 `false` |
| `POST /api/projects/[slug]/branches/[branchId]/commits` | `{ paragraphs: [{ paragraph_id: string \| null, content: string }] }`；`paragraph_id = null` 表示新段落，数组顺序即 `position`，被省略的旧段落写 tombstone | `{ commit_id, branch_id, seq, content_hash, paragraphs: [{ paragraph_id, position, content }] }`，`paragraphs` 为按 `position` 升序的非 tombstone 投影 |

## 4. 成员变化时的执行顺序

成员移除、退出、邀请接受，都会触发系统动作。必须在**同一事务**内按固定顺序执行，否则不变量 2 会被瞬时破坏：

1. 先跑 T17 / T18（关闭或解指派）。
2. 再跑自审资格重算：T16a / T19 / T21。
3. 最后写 outbox。

审稿人被移除且成员降为 1 时，正确结果是「已通过·自审」，不是「待指派」。成员主动退出（`member_left`）与移除共用同一套阶段顺序与后续处置，复用 `member_removed` 通知事件（见 §6）。T20 所有权交接不整体进入本序列：不触发 T17 / T16a / T19 / T21；仅当旧主编是任一未结 MR 的被指派审稿人时，在交接事务内按 §3 T20 执行 T18 处置以维持不变量 1。

成员关系变更（创建项目、邀请兑换、移出、退出、交接）与 `users.permission_version` 递增必须在同一事务内完成；受影响用户集合、递增时机与响应返回口径以 [01-common.md](./01-common.md) §7 为单一事实源。

## 5. 合并链路

合并是全系统最危险的一段。按下面四步实现，顺序不能调。

```
① 幂等记录命中 → 原样返回首次结果
② 复检 MR 状态：
     merged  → 返回首次结果
     closed  → 409 invalid_transition
     不在 {approved_pending_merge, approved_self} → 409 invalid_transition
     approved_base_token IS NULL → 409 invalid_transition（T10 / T11）
     approved_self 且复核自审资格失败 → 409 self_review_no_longer_valid，并走 T16a
③ 按「项目行 → MR 行 → INSERT 幂等占位 → 主干行」顺序取锁，比较 approved_base_token 与当前主干 token：
     不相等 → 重算段落交集
                有交集 → 条件 UPDATE 迁 T8 → 409 conflict_detected
                无交集 → 刷新锚点 → 409 main_advanced（附新 token）
     相等   → 用客户端 token 做 CAS
                不匹配 → 409 main_advanced（不重算冲突，主干自通过后未变）
                匹配   → 合并，分配 seq，生成 token，写主干
④ 条件 UPDATE 影响 0 行 → 回滚整个事务（含幂等占位）并回 ②，最多重试一次，仍 0 行 → 409 invalid_transition
   条件 UPDATE 覆盖两类 MR 行写入：T8 状态/锚点更新（含 T16a 修正）与 T10 / T11 最终 MR 状态更新
```

四条硬约束：

1. **客户端 token 只做乐观锁，不承担冲突判定。** 冲突基准是 MR 上的 `approved_base_token`。用错基准会导致「客户端刷新 token 后直接覆盖主干」。
2. **锁序固定为 项目行 → MR 行 → 主干行，且合并事务必须先取项目行锁。** 主干指针（`main_revision_seq` / `main_revision_token`）与 `version_no` 都落在 `project` 行上，取主干行锁在实现上就是对 `project` 行做 `SELECT … FOR UPDATE`；旧版本「合并事务不取项目行锁」的写法与 schema 冲突，同一事务里既想更新主干指针又不锁 `project` 行，等于在不持锁的行上做 CAS。顺序必须是：先按 `project.id` 锁项目行 → 再锁 `mr` 行（复检状态）→ 尝试 INSERT 幂等占位 → 再取主干行锁，最后在同一项目行内写主干。**禁止反向取锁**（先 MR 后项目、先主干后 MR），违反会产生死锁。
3. **幂等键是 `(mr_id, client_request_id)` 唯一索引，INSERT 优先，写入位置固定在项目行锁与 MR 行锁之后。** 胜方在同一事务内先 INSERT 占位（仅胜方可见）；失败且不产生状态变更时随事务回滚（不落幂等表）；产生 T8 锚点 / 冲突等状态修正后显式释放占位再返回业务码；合并成功时用首次结果落定结果行。落败方在唯一索引上等待胜方提交并原样返回其结果，不返回 5xx。
4. `approved_self` 在合并时仍复核一次自审资格，失败返 409 `self_review_no_longer_valid` 并走 T16a。正常流程下 T16a 已先行，此分支只在并发窗口触发，属防御性代码，必须有但不能靠它保证正确性。

`mr` 行写入统一走条件 UPDATE：`WHERE id = ? AND status = 锁内复检状态 AND round_number = 锁内复检轮次 AND status NOT IN 终态`；影响 0 行按 ④ 处理，避免覆盖并发变更。

**合并响应与 `merge_snapshot` 键集**：持久化列 `mr.merge_snapshot` 与服务层 `MergeSnapshot` 使用 camelCase 键：`versionNo`、`mainRevisionSeq`、`mainRevisionToken`、`mergedAt`、`paragraphIds`；HTTP 成功响应统一投影为 snake_case，顶层键集 `{ status, version_no, main_revision_token, merge_snapshot }`，`merge_snapshot` 对外子键为 `version_no`、`main_revision_seq`、`main_revision_token`、`merged_at`、`paragraph_ids`（端点键集见 §11.1）。`main_revision_seq` 属内部标识，仅用于相容旧响应，对外权威为 `main_revision_token`；若需移除需另立变更。读取幂等记录时兼容旧 snake_case 键，写出一律 camelCase。

## 6. 通知与 outbox

| event_type | 收件人 | permanent | 失效条件 |
|---|---|---|---|
| `mr_created` | 主编 | 否 | MR 进入终态 |
| `reviewer_assigned` | 审稿人 | 否 | 撤销 / 改派 / 拒绝 / 审稿人被移除 |
| `assignment_rejected` | 主编 | 否 | MR 进入终态 |
| `changes_requested` | 发起人 | 否 | MR 进入终态 |
| `resubmitted` | 审稿人 | 否 | 撤销 / 改派 / 审稿人被移除 |
| `approved` | 主编 | 否 | 已通过被作废（T9 / T16 / T18） |
| `conflict_detected` | 主编 + 发起人 | 否 | 冲突解除（T9）或审稿人被移除（T18） |
| `merged` | 发起人 + 审稿人 | 是 | 不失效 |
| `closed_by_owner` / `withdrawn_by_author` / `closed_by_system` | 发起人 + 审稿人 / 主编 + 审稿人 / 主编 | 是 | 不失效 |
| `invitation_sent` | 被邀请人（仅当绑定邮箱已有账号时写入） | 否 | 过期 / 撤销 / 已接受 |
| `invitation_accepted` | 主编 | 是 | 不失效 |
| `member_removed` | 其他主编（聚合 1 条，排除当事人；成员退出 `member_left` 复用本事件）+ 当事人（账号级 1 条） | 是 | 不失效 |
| `ownership_transferred` | 新旧主编 + 全体有效成员 | 是 | 不失效 |
| `collaborator_added` | 被添加者 | 否 | 协作关系解除 |
| `collaborator_removed` | 被移除者 | 否 | 协作关系重建或被移出 |

- 写通知与改状态在**同一事务**，通过 `notification_outbox` 落行；dispatcher 异步投递，失败重试，不改状态。
- **收件人的唯一事实源是本节**：§3 的通知列只引用本节的事件与收件人，不得另立口径；`permanent` 取值见 [01-common.md](./01-common.md) §4。
- **事件复用**：不为下列场景新增 `event_type`（01 §4 固定 17 个）。`assignment_rejected` 一事件两语义，由来源转移区分：审稿人主动拒绝（T4）与审稿人被移除后需要重新指派（T18）；`mr_created` 在 T16a 复用为「自审资格失效、MR 重新进入待指派」，收件人仍为主编并按 §3 T16a 排除操作者本人；成员退出（`member_left`）复用 `member_removed`，收件人为除当事人外的其他主编聚合 1 条（无其他主编则 0 条）+ 当事人账号级 1 条。
- **`invitation_sent` 投递口径**：创建邀请时仅当绑定邮箱（归一化后）已有账号才写入站内通知行；无账号时只落邀请行与 outbox 幂等标记，不写 `notification` 行，用户后续注册也不补发。
- **生命周期**：入队（与状态变更同事务）→ dispatcher 按 `FOR UPDATE SKIP LOCKED` 取行（只领取 `delivered_at IS NULL AND dead_at IS NULL` 的行）→ 投递 `notification` 行 + 推送 → **投递成功写 `delivered_at`，不删行、不再被领取**；已投递行保留 24 小时供命令幂等重放与排障，之后由维护任务清理。`attempts` 达到上限时写 `dead_at` 并停止重试、告警交人工，禁止无限重试；`dead_at` 行保留 7 天后由维护任务清理。
- **幂等作用域**：`op_id` 唯一索引保护**入队侧**——同一 `op_id` 重复入队只产生一行，不会产生第二条通知。投递是**至少一次**语义；写 `delivered_at` 前崩溃或投递后响应丢失都会重投，去重责任在 deliver 侧（消费方按 `notification.id` 幂等落库 / 覆盖展示）。禁止把「outbox 行只投一次」当作去重依据。
- **成员命令的幂等标记复用 outbox**：成员移除 / 退出 / 邀请 / 交接命令复用 `notification_outbox.op_id` 唯一索引作为命令级幂等标记（查询该行是否存在来判断重放）。投递成功不再删行，因此在 24 小时保留期内同一 `op_id` 重放始终命中并返回重放结果，不再出现「投递后立即失效」的窗口；超过保留期被维护任务清理后不再保证幂等（与 `merge_idempotency` 24 小时保留同口径）。
- 一次成员移除不管关掉多少 MR，主编只收 **1 条**聚合通知，载荷不含 MR 数量。
- 通知载荷禁含：标题、正文摘要、段落内容、成员姓名、项目名称、分支名。只存事件类型与不透明 ID。
- **失效不写库**：转移副作用中的 `invalidate_notifications` 不修改通知行、不写失效标记；通知失效全部在读取列表 / 未读数时按本节事件谓词重算（判定口径见 §10）。`permanent = true` 不参与重算，但仍受「成员关系解除后整体隐藏」约束。

## 7. 邀请

| 环节 | 要求 |
|---|---|
| 生成 | token ≥ 128 bit CSPRNG，只存哈希，明文仅出现一次 |
| 绑定 | 创建入口仅允许 `invitee_identity_type = 'email'`，其他值返 400 `invalid_request`；`normalized_value` 按 §14.1 归一化（去首尾空白并转小写）后落库；兑换时要求类型为 `email`、归一化值等于当前登录用户的 `email_normalized` 且邮箱已验证。历史非 `email` 行兑换仍一律 410 `invite_invalid` |
| 邮箱 | 必须已验证才可兑换；注册即写入 `email_verified_at`（§14.1），未注册用户需先按绑定值注册 |
| 角色 | 邀请可授予的角色集合：`AUTHOR`、`REVIEWER`；授 `OWNER` 返 400 `invite_role_invalid` |
| 兑换与撤销 | 对同一行做互斥条件 UPDATE：`used_at IS NULL AND revoked_at IS NULL AND expires_at > now()`，后到者 410 `invite_invalid` |
| 已是成员 | 只做角色并集，不重复建关系 |
| 失败提示 | 过期、撤销、已用、身份不符、未验证统一 410 `invite_invalid`，不区分原因；身份校验通过后项目已归档优先返 410 `project_archived`，边界见 §11 |
| 幂等重放 | 复用 outbox 标记重放时不得跳过权限校验：重放判定在请求者当前权限校验通过后执行，被撤销或已失去主编权限者重放返 403 `forbidden`，不返回首次创建结果 |

## 8. 成员移除与归档

单事务：项目行锁 → 成员状态 → T17 → T18 → 自审重算 → outbox。成员移出（`member_removed`）与主动退出（`member_left`）共用该链路与处置：退出由本人发起，不要求主编权限；归档项目拒绝 410 `project_archived`；退出后成员数为 0 则归档。

`removal_op_id` 幂等：复用 `notification_outbox.op_id` 唯一索引作为重放标记（`op_id` 由写入口的 `Idempotency-Key` 映射，见 07 §6）。投递成功写 `delivered_at` 而不删行，因此 24 小时保留期内同一 `op_id` 重放始终命中并返回重放结果；超过保留期被清理后不再保证幂等（口径见 §6）。T20 交接不走本节链路；旧主编因交接失去成员资格且被指派审稿人的 MR 按 §3 T20 执行 T18 处置，不经过本节移除 / 退出入口。

被移除 / 退出者的处置：

- 其发起的未结 MR → T17 关闭。
- 其被指派的 MR → T18 退回待指派。
- 其分支保留只读，标记「作者已离开」。
- 其历史评论保留，署名显示「原审稿人」或「原协作者」。

归档：项目最后一名成员退出 → 归档。成员关系保留，公开页与「我的项目」中的归档条目可读，其余接口 410 `project_archived`，未结 MR 走 T17。存档不阻止公开页读取。

## 9. 投影与双视图

**主干历史投影（非主编）**：只输出 `version_no`、`date_utc`、`diff`、`anchor`。不输出内部版本 ID、内部 seq、来源 MR、提交者、分支名、提交说明、精确时间。`version_no` 按内部 seq 升序分配，严格递增且连续。

**冲突面板双视图**：两版必须独立接口、独立 DTO。

| 字段 | 主编全量版 | 作者受限版 |
|---|---|---|
| 顶层 `scope` | `owner_full` | 不存在该键 |
| `conflict_segments[].paragraph_id` | 输出 | 输出 |
| `conflict_segments[].main_content` | 输出 | 输出 |
| `conflict_segments[].branch_content` | 输出 | 输出（己方分支侧） |
| `conflict_segments[].anchor` | 输出 | 输出 |
| `competing_mr_ids[]` | 输出（当前为空数组，待定） | 禁止 |
| `queue_position` | 输出（当前为 `null`，待定） | 禁止 |
| `other_conflicts[]` | 输出（当前为空数组，待定） | 禁止 |
| `segment_owners[]` | 输出（当前为空数组，待定） | 禁止 |
| `main_history[]` | 全量含来源 | 仅序号 + 日期 |
| `resubmit_action` | false | true |

冲突面板字段精确口径：

- `conflict_segments[]`：取 §2.1.7 的两侧变更集交集，按 `anchor` 升序、同 `anchor` 按 `paragraph_id` 字典序排列；每项键集固定为 `{ paragraph_id, main_content, branch_content, anchor }`。
- `anchor`：类型 `number`；取冲突段在主干 current 快照中的 `position`，current 中缺失时回退 head（分支头快照）的 `position`，两者都缺失回退 `0`。
- `main_content` / `branch_content`：分别取 current / head 中该段落的 `content`；该段落为 tombstone 或在该快照中缺失时输出空串 `""`（不新增 `is_tombstone` 等字段，守键集白名单）。
- `competing_mr_ids`、`queue_position`、`other_conflicts`、`segment_owners`：当前实现为最小占位（数组字段输出空数组、`queue_position` 输出 `null`）；**字段必须存在但生成规则待定（决策人技术负责人）**，实现不得编造跨 MR 语义（不得伪造竞争 MR、队列位次、其他冲突或段落归属）。
- `main_history[]`：全量版子键固定 `{ version_no, date_utc, source_mr_id }`，`source_mr_id` 无对应合并来源时输出 `null`；受限版子键固定 `{ version_no, date_utc }`，禁止出现 `source_mr_id`。`date_utc` 为 `YYYY-MM-DD` 格式的 UTC 日期（按 UTC 向下取整到日）。
- 顶层键集：全量版含 `scope` 且值为 `"owner_full"`，另含 `conflict_segments`、`competing_mr_ids`、`queue_position`、`other_conflicts`、`segment_owners`、`main_history`、`resubmit_action`；受限版顶层只有 `conflict_segments`、`main_history`、`resubmit_action`，**不含 `scope`**。
- 状态限制：仅 `approved_conflicted` 状态存在冲突面板，其他状态访问冲突面板返回 404 `not_found`（与不可见同形）。
- 身份叠加：主编兼发起人时，全量入口（`getConflictPanelForOwner`，如有直接调用）按主编身份返回全量版，受限入口（`getConflictPanelForAuthor`）按发起人身份返回受限版，两版各自独立鉴权；HTTP GET 路由 `/api/projects/[slug]/merge-requests/[mrId]/conflicts` 按 [03-frontend.md](./03-frontend.md) §3「发起人 > 主编」优先，主编兼发起人返回受限版。

受限版约束：无 null 占位、游标不可解码出被禁 ID、不得复用全量版的选择器。

## 10. 权限裁剪落点

| 落点 | 要求 |
|---|---|
| 项目内读 | 先算可见集合，再取数据；不可见返 404 `not_found` |
| 列表 / 搜索 | 可见集合作为查询条件下推，不允许内存过滤；先过滤再分页 |
| 分页 | `(sort_key, id)` 复合游标；`total` 按可见集合计算；`page_size` 缺省取 20、上限 100，超过上限返 400 `page_size_exceeded`，非整数或小于 1 返 400 `invalid_request`；游标非法返 400 `invalid_cursor`；`snapshot_token` 规则见本节末第一条 |
| 通知 | 读取时重算权限，不信任写入时快照；`total` 与 `unread_count` 用同一次聚合查询（`count(*) filter`）计算，成员关系解除后的隐藏口径见本节末第二条 |
| 跨项目视图 | 以 `user_id` 为界，不受 `project_id` 约束，按各项目角色分别裁剪 |
| 公开页 | 免登录独立接口，只输出已合并主干渲染结果；`ETag = main_revision_token`，响应体另含 ETag 专用字段 `revision_token`（与 `main_revision_token` 同值）；`ETag` / `If-None-Match` 304 判定与 `Cache-Control` 响应头由路由层负责：`/api/public/projects/[slug]` 返回 `Cache-Control: public, max-age=0, must-revalidate` 并保留 ETag / 304，其余数据与权限响应一律 `private, no-store`，`ApiRouteResult.cacheControl` 是唯一覆盖入口（未声明时包装层默认 `private, no-store`）；归档项目公开页仍可读 |
| 权限缓存 | 禁止。角色变更后第一个请求即生效 |

四条口径的完整定义：

1. **`snapshot_token`**：HMAC-SHA256 签发的不透明令牌，载荷只含 `{scope, userId, issuedAt}`。`scope` 绑定列表与项目（如 `mr_list:<projectId>`），令牌不可跨列表换用；`userId` 绑定身份，禁止 A 的令牌被 B 用于翻页；`issuedAt` 决定有效期，默认 15 分钟。首次响应下发，翻页必须携带；带 `cursor` 却不带 `snapshot_token`、或签名、`scope`、`userId`、有效期任一不符，统一返 400 `invalid_cursor`（不新增独立业务码），客户端重置为第一页。令牌不缓存权限：每页仍按当前角色重算可见集合并据此裁剪——权限收窄立即生效（已不可见的条目不再返回），权限放宽不回溯已返回的页，`total` 按当前可见集合重算。
2. **通知隐藏**：项目类通知按 `occurred_at < removed_at` 判定隐藏，即读取谓词同时要求「用户当前是有效成员（存在 `removed_at IS NULL` 的角色行），且不存在 `project_member.removed_at > notifications.occurred_at` 的角色行，且不存在 `member_removal_events.removed_at > notifications.occurred_at` 的记录」；不新增 `hidden_at` 字段、不改写历史行、不物化隐藏状态。成员被移除或退出（T17 / T18 所在同一事务）时，除在 `project_member` 上把该用户所有 `removed_at IS NULL` 的角色行写入同一解除时刻并保留历史行外，同事务写入 `member_removal_events(project_id, user_id, removed_at)`；重新加入时按被授予的角色清空 `project_member.removed_at`（角色并集），不清除其他角色行，也不清除 `member_removal_events` 历史事件。同角色重新加入后历史项目类通知仍不可见；账号级通知（`project_id` 为 NULL）不受成员关系影响。重新加入同一项目后，解除前的项目类通知不恢复（[01-common.md](./01-common.md) §5.2）。
   - **T20 交接的影响**：交接时写入旧主编 OWNER 行的 `removed_at` 同样参与上述谓词；若旧主编仍以其他角色留任，其历史项目类通知的隐藏边界按该时刻计算。
3. **项目内搜索**：可见集合下推（主干当前快照段落、分支头提交段落按分支可见性、评论按 MR 可见性）作为查询条件下推，不允许内存过滤，先过滤再分页；`q` 去首尾空白后长度 1–100 字符，非法返 400 `invalid_request`；LIKE 通配符 `%`、`_` 与转义符 `\` 转义（按字面量匹配）；`snippet` 截取 ≤ 200 字符；结果使用列表信封（`items`、`total`、`next_cursor`、`snapshot_token`）；`total` 与分页行在同一次查询中用 `count(*) over()` 窗口算出（仅游标越过末页无行可返回时补一次 count）；关键词匹配依赖 `pg_trgm` GIN 索引；排序键当前为确定性稳定键（`kind` 为主干段落 / 分支段落 / 评论分组前缀，组内按 `position` / `id`），完整排序语义标 `待定`（决策人技术负责人），实现不得依赖随机 UUID 时间戳顺序；`snapshot_token` 绑定 `projectId` + `q` 摘要 + `userId`（换 `q` 或换用户复用旧令牌返 400 `invalid_cursor`）。
4. **分支列表与轮次对比**：分支列表 `GET /api/projects/[slug]/branches` 用 `branchVisibilityScope`（01 §5 第 5 行）把可见集合下推为 WHERE 条件，先过滤再分页，排序 `created_at` 倒序、`id` 倒序，列表信封与 `snapshot_token`（scope `branch_list:<projectId>`）规则同上；条目的 `latest_mr`（`{ mr_id, status, round_number }`）只从当前请求方可见的 MR 中取最新一条，无可见 MR 时为 `null`，不泄露他人 MR 存在性。轮次对比 `GET /api/projects/[slug]/merge-requests/[mrId]/rounds` 按 MR 可见性（`review_round` 行）先裁决后取数，返回按 `round_number` 升序的轮次快照；每轮段落取该轮 `headRevisionInternal` 指向的分支提交快照（`source_type = 'branch_commit'`，非 tombstone、按 `position` 升序），不返回内部版本值。

## 11. 接口职责清单

不规定 URL 与 HTTP 方法，只规定能力与拒绝码。前端按此对齐。入口的 400 / 401 / 404 先后顺序按 [01-common.md](./01-common.md) §8 执行，本节不另立口径。

| 能力 | 允许谁 | 主要拒绝码 |
|---|---|---|
| 注册（邮箱 + 密码 + 必传 `display_name` 形状校验，显示名由服务端派生） | 任何人（尚无会话，不校验 CSRF） | 400 `invalid_request`、429 `rate_limited` |
| 登录 | 任何人（尚无会话，不校验 CSRF） | 400 `invalid_request`、401 `invalid_credentials`、429 `rate_limited` |
| 读当前会话（身份 + CSRF 令牌） | 任何人；未登录返 401 | 401 `unauthenticated` |
| 登出（撤销当前会话） | 已登录；属写操作，需 CSRF；成功返回 204 | 401 `unauthenticated`、403 `forbidden` |
| 修改密码 | 已登录；属写操作，需 CSRF；成功返回 204 | 400 `invalid_request`、401 `unauthenticated`、401 `invalid_credentials`、403 `forbidden` |
| 读公开页 | 任何人（免登录） | 404 |
| 读项目基本信息 | 任何人 | 404 |
| 读主干段落快照 | 成员 | 404 |
| 读主干历史 | 成员，按身份投影 | 404 |
| 读冲突面板（全量 / 受限） | 主编 / 发起人；仅 `approved_conflicted` 状态 | 404 `not_found` |
| 读分支列表 / 内容 / 提交 | 主编、所有者、协作者、被指派审稿人 | 404 |
| 读 MR 轮次对比 | 按 MR 可见性（主编、发起人、协作者、被指派审稿人） | 未登录 / 不可见 404 `not_found`；归档 410 `project_archived` |
| 更新项目设置（名称 / 简介） | 主编 | 401 `unauthenticated`、400 `invalid_request`、403 `forbidden`、404 `not_found`、410 `project_archived` |
| 写分支 / 提交快照 | 仅分支所有者 | 401 `unauthenticated`、400 `invalid_request`、403 `forbidden`、404 `not_found`、410 `project_archived` |
| 创建项目 | 任意已登录用户 | 401 `unauthenticated`、400 `invalid_request` |
| 创建分支 | 项目有效成员且有效角色含 `OWNER` 或 `AUTHOR` | 401 `unauthenticated`、400 `invalid_request`、403 `forbidden`、404 `not_found`、410 `project_archived` |
| 创建 MR | 项目成员 | 403、409 `active_mr_exists` |
| 指派 / 撤销 / 改派 | 主编；自己发起的 MR 不得撤销改派 | 400 `assignee_invalid`、403 |
| 拒绝指派 | 当前 assignee | 403、409 |
| 请求修改 / 通过 | 当前 assignee | 403、409 |
| 重新提交 / 撤回 / 解决冲突 | 仅 `author_id` | 403 `forbidden`、409 |
| 退回 | 主编，且自己不是发起人时可撤销改派；退回本身无此限制 | 409 |
| 关闭 | 主编 | 409 |
| 合并 | 主编 | 400 `missing_revision`、409 `main_advanced` / `conflict_detected` / `invalid_transition` |
| 成员管理 / 交接 / 邀请 | 主编 | 401 `unauthenticated`（未登录入口）、400 `transfer_target_invalid`、`invite_role_invalid` |
| 退出项目（`member_left`） | 已登录的有效成员 | 401 `unauthenticated`、404、410 `project_archived` |
| 邀请兑换 | 已登录且身份匹配、邮箱已验证，**豁免成员校验** | 401 `unauthenticated`、410 `invite_invalid`、410 `project_archived` |
| 增删协作者 | 仅发起人 | 401 `unauthenticated`、400 `collaborator_invalid`、403 |
| 评论 | 发起人、协作者、被指派审稿人、主编（写）；读按 MR 可见性裁剪 | 读写分离：读入口未登录 404 `not_found`；写入口未登录 401 `unauthenticated`、缺/错 CSRF 403 `forbidden`、归档 410 `project_archived`；其余不可见 404 `not_found`、可见但无写权限 403 `forbidden` |
| 讨论串状态切换 | 发起人、被指派审稿人、主编；协作者不可切换 | 不可见 404 `not_found`、无写权限（含协作者）403 `forbidden`、未登录写入口 401 `unauthenticated`、缺/错 CSRF 403 `forbidden`、归档 410 `project_archived` |
| 项目内搜索 | 项目有效成员（按矩阵裁剪） | 未登录 / 非成员 404 `not_found`；归档且可见 410 `project_archived`；400 `invalid_request` / `page_size_exceeded` / `invalid_cursor` |
| 收到的待处理邀请（跨项目） | 登录用户本人 | 401 `unauthenticated` |
| 发出的待处理邀请（项目内） | 主编 | 404 `not_found`（未登录与其他身份同形）、410 `project_archived` |
| 我的项目 / 通知 | 登录用户本人 | 401 `unauthenticated`（仅入口，不用于区分资源） |

**写入口未登录一律 401**：依赖登录的写操作入口（创建项目、创建分支、分支提交、创建 / 撤销邀请、移出成员、交接、退出、邀请兑换等）未登录返回 401 `unauthenticated`，先于 CSRF 403 与资源 404；项目内只读资源未登录仍返 404（[01-common.md](./01-common.md) §8）。

**邀请兑换在归档项目上的口径**：身份校验（身份类型、绑定值、邮箱已验证）先于归档判定：身份不符仍 410 `invite_invalid`；身份通过后项目已归档一律 410 `project_archived`（先于已用 / 撤销 / 过期判定）；其余失败统一 410 `invite_invalid`。依据：归档是项目级只读状态，与 §8 归档口径一致；身份校验前置避免向非目标身份泄露项目状态。

### 11.1 DTO 字段单一事实源

服务层 DTO（`server/services/dto.ts`、`branches.ts`、`public-page.ts`、`commands/projects`、`commands/branches`）是接口字段的唯一事实源；前端 `app/shared/api/types.ts` 只做同名映射，不得新增或改名。关键键集：

| DTO | 键集 | 备注 |
|---|---|---|
| 成员列表 `MemberListResult` | `items[].{user_id, display_name, roles, joined_at}`、`total` | 无列表信封；`display_name` 取 `users.display_name`，用于界面向主编展示成员名而不是只暴露原始用户 ID |
| 我的项目 `MyProjectEntryView` | `project_id`、`slug`、`name`、`roles`、`archived`、`read_only` | 列表信封 `MyProjectListResult`；可见集合在 SQL 内下推并按 `created_at`、`project_id` 升序游标分页；对外寻址用 `slug` |
| 通知 `NotificationEntry` | `notification_id`、`event_type`、`resource_type`、`resource_id`、`project_id`、`project_slug`、`occurred_at`、`read`、`permanent` | 列表顶层另含 `unread_count` |
| MR 列表 `MergeRequestListItem` | `mr_id`、`project_id`、`status`、`round_number`、`self_review`、`close_reason`、`created_at`、`updated_at`、`viewer_relation` | 详情（`MergeRequestDetail`）追加 `author_id`、`assignee_id`（不可见为 `null`）、`main_revision_token`、`viewer_relations`；`viewer_relations` 是当前请求用户自身的全部关系集合，按 03 §3 优先级排序且首项恒等于 `viewer_relation`（无关系为 `["reader"]`） |
| 公开页 `PublicProjectPage` | `slug`、`name`、`intro`、`version_no`、`main_revision_token`、`updated_at`、`revision_token`、`paragraphs[].{paragraph_id, position, content}` | 见 §10 公开页 |
| 分支 `BranchDetail` | `id`、`name`、`owner_id`、`abandoned_mark`、`writable`、`paragraphs[]` | 键集与公开页段落同形 |
| 分支列表 `BranchListItem` | `branch_id`、`name`、`owner_id`、`owner_display_name`、`abandoned_mark`、`writable`、`latest_mr`、`created_at` | 列表信封 `BranchListResult`；`latest_mr` 为 `{ mr_id, status, round_number } \| null`，只从当前请求方可见的 MR 中取最新一条；端点 `GET /api/projects/[slug]/branches`；`created_at` 倒序 |
| 项目基本信息 `ProjectOverview` | `slug`、`name`、`intro`、`archived`、`read_only`、`viewer_roles` | 读项目基本信息 `GET /api/projects/[slug]` 与更新项目设置 `PATCH /api/projects/[slug]` 同形 |
| 轮次对比 `MergeRequestRoundsView` | `mr_id`、`rounds[].{round_number, created_at, voided, voided_at, paragraphs[].{paragraph_id, position, content}}` | 端点 `GET /api/projects/[slug]/merge-requests/[mrId]/rounds`；`rounds` 按 `round_number` 升序；`paragraphs` 取该轮分支头提交快照（非 tombstone、按 `position` 升序）；只读视图，不用列表信封 |
| 创建项目 `CreateProjectResult` | `project_id`、`slug`、`name`、`intro`、`role`、`main_revision_seq`、`main_revision_token`、`permission_version` | 见 §3.1；`permission_version` 为创建者变更后的最新值 |
| 创建分支 `CreateBranchResult` | `branch_id`、`project_id`、`name`、`owner_id`、`abandoned_mark` | 见 §3.1 |
| 分支提交 `BranchCommitResult` | `commit_id`、`branch_id`、`seq`、`content_hash`、`paragraphs[].{paragraph_id, position, content}` | 见 §3.1 |
| 评论 `CommentEntry` | `comment_id`、`author_id`、`body`、`paragraph_id`、`thread_id`、`thread_status`、`round_number`、`created_at`、`voided` | `voided` 来自 `mr_round.voided_at` 非空；不泄露内部版本值；`thread_status` 为讨论串当前状态 `open` / `resolved`（带 `thread_id` 的评论），MR 级评论（`thread_id` 为 null）返回 `null`，列表以 join 批量取回 |
| 评论列表 `CommentListResult` | 列表信封 `items[]`、`total`、`next_cursor`、`snapshot_token`，`items[]` 为 `CommentEntry` | 端点 `GET/POST /api/projects/[slug]/merge-requests/[mrId]/comments`；查询参数 `scope=latest\|all`，默认 `latest` |
| 讨论串状态 `ThreadStatusResult` | `project_id`、`mr_id`、`thread_id`、`paragraph_id`、`status` | 端点 `PATCH /api/projects/[slug]/merge-requests/[mrId]/threads/[threadId]`；`status` 仅 `open` / `resolved` |
| 项目内搜索 `ProjectSearchItem` | 段落（主干）：`kind`、`source`（`main`）、`paragraph_id`、`snippet`；段落（分支）：`kind`、`source`（`branch`）、`branch_id`、`paragraph_id`、`snippet`；评论：`kind`（`comment`）、`mr_id`、`comment_id`、`snippet` | `kind` 取 `paragraph` / `comment`；结果使用列表信封 `ProjectSearchResult`；`snippet` ≤ 200 字符；端点 `GET /api/projects/[slug]/search` |
| 收到的待处理邀请 `ReceivedInvitationItem` | `invitation_id`、`project_id`、`project_slug`、`project_name`、`role`、`expires_at`、`created_at` | 列表信封 `ReceivedInvitationListResult`；只返回 pending（未用、未撤销、未过期），按 `expires_at` 升序；不含 token 明文与哈希；`待定`：归档项目的收到邀请当前仍展示（兑换时 410 `project_archived`，决策人技术负责人） |
| 发出的待处理邀请 `SentInvitationItem` | `invitation_id`、`role`、`normalized_value`、`expires_at`、`created_at` | 列表信封 `SentInvitationListResult`；只返回 pending（未用、未撤销、未过期），按 `expires_at` 升序；不含 token 明文与哈希 |
| 认证会话响应 | `user_id`、`display_name`、`csrf_token` | 见 §14.1 / §14.3 |

**权限变更响应字段**：创建项目、邀请兑换、移出成员、退出、所有权交接的成功响应顶层均含 `permission_version`（整数，操作者本人变更后的最新值，字段与递增口径见 [01-common.md](./01-common.md) §7）。既有键集不变并追加该字段：邀请兑换为 `{ project_id, role, was_already_member, role_added, permission_version }`；移出 / 退出在 `{ project_id, removed_user_id, archived, replayed, transitions }` 上追加；所有权交接在 `{ project_id, previous_owner_id, next_owner_id, replayed }` 上追加；创建项目键集见上表 `CreateProjectResult`。

**MR 动作端点与响应键集**：

- 动作类端点（`assign`、`unassign`、`reject-assignment`、`request-changes`、`approve`、`resubmit`、`resolve-conflict`、`return`、`close`、`withdraw`）成功响应键集固定为 `{ project_id, mr_id, status, round_number, assignee_id, close_reason, self_review, was_self_review, collaborator_ids }`；`self_review` 为派生字段（`status == approved_self`），`close_reason` 未关闭为 `null`。
- 合并端点（`POST /api/projects/[slug]/merge-requests/[mrId]/merge`）成功响应键集固定为 `{ status, version_no, main_revision_token, merge_snapshot }`；`merge_snapshot` 对外子键为 `version_no`、`main_revision_seq`、`main_revision_token`、`merged_at`、`paragraph_ids`。`main_revision_seq` 属内部标识，仅用于相容旧响应，对外权威为 `main_revision_token`；若需移除需另立变更。
- `assign` 端点（`POST /api/projects/[slug]/merge-requests/[mrId]/assign`，请求体 `{ assignee_id }`）共用 T3 / T15：服务端先按 T3（首派）判定；仅当 T3 返回 `invalid_transition` 时，再按 T15（已指派再指派）判定一次，并把 T15 的结果作为最终结果。失败码优先级按实现：T3 的 `not_found`（不可见）、`forbidden`（非主编）、`assignee_invalid`（候选非法）直接返回，不进入 T15；T3 因状态不是 `pending_assignment` 返回 `invalid_transition` 才回退 T15；T15 内部按 `not_found`（可见性）→ `forbidden`（非主编）→ `invalid_transition`（状态不在待我审 / 待我修改）→ `forbidden`（主编即发起人）→ `assignee_invalid`（候选非法）顺序返回。
- `error.status`：错误信封中的 `error.status` 为可选字段，仅 `invalid_transition` 允许携带；已实现：MR 状态机触发 `invalid_transition` 时携带当前 MR 状态（覆盖 MR 命令转移 / 合并 / 协作者路径、成员序列条件 UPDATE 失败路径与路由层错误映射）；非 MR 场景（交接、邀请角色授予、尚未建 MR 行的创建入口）不携带该字段。前端不得依赖该字段渲染状态，只按 `error.code` 处理。
- 冲突面板 GET 路由为 `/api/projects/[slug]/merge-requests/[mrId]/conflicts`，按身份返回对应 DTO（受限版 / 全量版）；未登录或不可见 404 `not_found`，非 `approved_conflicted` 状态 404 `not_found`。

**MR 详情补充字段**：`MergeRequestDetail` 含 `main_revision_token`（项目当前主干 token，合并 CAS 直接取自详情）与 `viewer_relations`（当前用户全部关系，按 03 §3 优先级排序、首项等于 `viewer_relation`；叠加身份如审稿人 + 主编为 `["assignee","owner"]`，发起人 + 主编为 `["author","owner"]`；无关系为 `["reader"]`）。前端合并二次确认按 `viewer_relations` 判断叠加身份。

## 12. 后端自检清单

上线前逐条确认，对应 [05-qa.md](./05-qa.md) 的契约断言：

- [ ] 主干历史投影响应键集等于白名单，递归扫描不到来源字段。
- [ ] `version_no` 严格递增且连续，同一版本两次请求结果一致。
- [ ] 列表翻页并集等于可见集合，`total` 等于可见集合基数。
- [ ] 成员移除后 `unread_count` 为 1（只剩账号级移除通知），重新加入不恢复。
- [ ] 单人项目：创建后 `self_review = true` 且 `status = approved_self`；成员增至 2 后 `pending_assignment`、轮次 +1、`was_self_review = true`；此后合并返回 409 `invalid_transition`。
- [ ] 权限变更响应返回 `permission_version`（存于 `users.permission_version`，默认 1，递增与返回口径见 [01-common.md](./01-common.md) §7），其后第一个读请求即按新角色裁剪。
- [ ] 冲突面板受限版键集等于白名单，`competing_mr_ids` 不存在；全量版 `competing_mr_ids` / `other_conflicts` / `segment_owners` 之外不得编造跨 MR 语义（当前最小占位为待定项，见 §9）。
- [ ] 同 `client_request_id` 重放返回同一结果，主干只前进 1。
- [ ] 无交集 CAS 失败返回 `main_advanced`，状态与轮次均不变。
- [ ] 指派协作者返回 400 `assignee_invalid`，且 `collaborator_ids` 不变。
- [ ] 单人项目第二条未结 MR 返回 409 `active_mr_exists`。
- [ ] 成员降为 1 时多余未结 MR 变 `closed` + `system_closed`。
- [ ] 协作者调重新提交 / 撤回 / 解决冲突返回 403。
- [ ] 未登录访问项目内只读资源返回 404 `not_found`；401 只出现在认证接口、显式登录入口与依赖登录的写操作入口（§14.3、§11）。
- [ ] 登出后旧 `ms_session` 立即不可用；会话过期返回 401；同用户其他设备会话不受影响（§14.3）。
- [ ] 写操作缺 `X-CSRF-Token` 或不匹配返回 403 `forbidden`；登录与注册不校验 CSRF（§14.4）。
- [ ] 登录失败统一 401 `invalid_credentials`，注册邮箱重复统一 400 `invalid_request`，限流 429；三者响应体无可区分差异（§14.1、§14.5）。
- [ ] 角色变更后第一个请求即按新角色裁剪，会话里不存在权限快照（§14.3）。
- [ ] 每个主干版本与分支头提交的内容行 `position` 从 0 连续，行数与快照段落数一致（§2.1.4）。
- [ ] 主干新版本的 `paragraph_id` 集合 ⊇ 上一版本，删除只体现为 tombstone 行（§2.1.5、§2.1.6）。
- [ ] 公开页与主干段落快照投影不出现 tombstone 段落，响应里没有 `is_tombstone` / `content_hash` / `source_id`（§2.1.6、§9）。
- [ ] 冲突集由 base / current / head 三份快照的两侧变更集求交，T7 与 T8 走同一函数（§2.1.7）。

## 13. 反面清单

这些写法都能跑，但会产生错误行为，开发时明确禁止：

| 禁止 | 后果 |
|---|---|
| 用客户端 token 判断是否需要复算冲突 | 客户端刷新 token 后直接覆盖主干 |
| 先分页再过滤 | 总数与页码泄露不可见资源的规模 |
| 把权限结果缓存到进程或会话 | 角色变更后旧权限继续生效 |
| 用 403 表示资源不存在 | 可被 ID 枚举探测存在性 |
| 用中文展示名做接口枚举 | 文案一改，前后端与测试全断 |
| 把协作者当项目角色存储 | 违反不变量 4，且可绕过评审 |
| 单人项目新建 MR 不加项目行锁 | 并发双击产生两条未结 MR，合并覆盖 |
| 把 T8 做成仅比较 token 的批量 UPDATE | 无交集 MR 被误判为冲突 |
| 通知失效按「资源终态」一刀切 | 合并、关闭这类永久通知会被自己抹掉 |
| 用 401 表示「资源存在但你没登录」 | 变成账号与资源存在性探针 |
| 密码明文或可逆存储、把会话令牌写进日志或错误体 | 一次拖库或日志泄漏即全量接管 |
| 把角色或权限写进会话快照并复用 | 角色变更后旧权限继续生效，违反 01 §10「权限不缓存」 |
| 用限流响应区分「账号存在 / 不存在」 | 撞库者据此枚举有效邮箱 |
| 把「两份快照的共有段落」当冲突集 | 分支改动、主干未动的段落被判冲突，正常通过全被拦下 |
| 在合并事务里逐段插入内容行 | 段落数线性放大往返，长事务锁住主干行（07 §8.2 禁 N+1） |

## 14. 认证与会话

只解决「你是谁」，不参与权限求值与 MR 状态机。项目权限一律按（用户 + 项目）实时求值，见 [01-common.md](./01-common.md) §3、§10。

### 14.1 账号与注册

| 项 | 要求 |
|---|---|
| 账号范围 | 全局账号表 `users`，一个规范化邮箱一行；账号不携带任何项目角色 |
| 规范化 | 去首尾空白并转小写后写入 `email_normalized`，以它做唯一键与登录查询 |
| 显示名 | 注册请求体包含 `email`、`password`、`display_name` 三个字段：`display_name` 客户端必传，服务端只做严格形状校验（1–128 字符且非空白，缺失 / 空白 / 超长 / 未知字段按 400 `invalid_request` 拒绝），**不采用客户端传入值**；`users.display_name` 一律取规范化邮箱 `@` 前的本地部分并写库（`a.b@example.com` → `a.b`）。邮箱格式保证本地部分非空，否则按 400 `invalid_request` 拒绝。自助修改显示名不在 MVP 范围，见 [README.md](./README.md) 非目标 |
| 邮箱验证 | **注册即视为已验证**：注册成功时写入 `email_verified_at = 注册时刻`，MVP 不发验证邮件（[01-common.md](./01-common.md) §9 第 14 项） |
| 重复注册 | 一律 400 `invalid_request`，提示「该邮箱不可用」，与「校验失败」共用同一响应形状，不区分是否已注册、不区分大小写变体 |
| 注册副作用 | 建账号 → 建会话（视为已登录）→ 返回 CSRF 令牌；注册**不**创建任何项目成员关系 |
| 成功响应 | 注册与登录成功均返回 HTTP 200，响应体 `{ user_id, display_name, csrf_token }`（`display_name` 为服务端落库值），并通过 `Set-Cookie` 下发会话 Cookie；服务端会话令牌不出现在响应体 |
| 邀请关系 | 邀请兑换仍要求「登录身份与绑定值一致 + 邮箱已验证」，未注册者需先按绑定值注册（§7） |

### 14.2 密码

| 项 | 要求 |
|---|---|
| 算法与参数 | Argon2id，`m = 64 MiB`、`t = 3`、`p = 1`；参数集中在配置层，升级参数时在登录成功路径上按新参数重算哈希 |
| 长度 | 12–128 个码点；只校验长度与非法控制字符，不强制字符类别组合、不裁剪内部空白 |
| 必备性 | **每个账号必须有密码**：注册必须写入 `password_hash`；不存在无密码账号，也不存在任何免密登录路径。登录时 `password_hash` 为哨兵值 `!unusable-password-hash` 或空串等不可校验值一律按 401 `invalid_credentials` 处理，与「邮箱不存在」同路径、同耗时 |
| 列约束 | `users.password_hash` 已收紧为 NOT NULL：迁移 `db/migrations/0006_password_hash_not_null.sql` 先将认证模块上线前遗留的无密码行回填哨兵值 `!unusable-password-hash`，再 `ALTER COLUMN password_hash SET NOT NULL`。哨兵值非 PHC 格式、不可通过 Argon2 校验、不满足可存哈希判定；登录与修改密码遇到该值统一按 401 `invalid_credentials` 处理，不得当作有效哈希或允许免密迁移 |
| 存储 | 只存带算法与参数前缀的哈希串；禁止明文、可逆加密、出现在日志与错误体（[07-engineering-standards.md](./07-engineering-standards.md) §4 脱敏） |
| 校验 | 常数时间比较；邮箱不存在时也执行一次等价耗时的哈希校验，避免用耗时区分账号存在性 |
| 失败响应 | 一律 401 `invalid_credentials`，`error.message` 固定一句，不区分「邮箱不存在」与「密码错误」 |
| 修改密码 | 已实现：`changePassword(ctx, userId, { currentPassword, newPassword, currentSessionId })`；校验当前密码（失败或当前哈希为哨兵值 `!unusable-password-hash` 统一 401 `invalid_credentials`）、新密码 12–128 码点与策略（失败 400 `invalid_request`）、会话账号缺失 401 `unauthenticated`；Argon2id 重新哈希后更新 `password_hash`，并在同一事务内撤销该用户其他会话、仅保留当前会话。路由 `POST /api/auth/password` 需登录 + CSRF，成功返回 204 |

### 14.3 会话

| 项 | 要求 |
|---|---|
| 令牌 | ≥ 128 bit CSPRNG，Base64URL 编码；服务端只存 `token_hash`，明文只出现在 `Set-Cookie` |
| Cookie | 名 `ms_session`；`HttpOnly`、`SameSite=Lax`、`Path=/`；生产环境 `Secure`；禁止设置 `Domain` |
| 有效期 | 绝对有效期 30 天（`expires_at = created_at + 30d`），不随活动续期；`last_seen_at` 只记录审计时刻，不续期、不延长 `expires_at` |
| 轮换 | 登录成功即新建会话行；同一用户允许多设备并存，各自独立撤销 |
| 撤销 | 登出撤销当前会话（写 `revoked_at`）；成员被移除、角色变更**不**撤销会话——权限每请求重算 |
| 校验顺序 | 取 Cookie → 按 `token_hash` 查会话 → 校验未过期且 `revoked_at IS NULL` → 得到 `user_id` → 再按 `(user_id, project_id)` 实时求角色 |
| 权限快照 | 禁止把角色或权限写入会话行或 Cookie；会话只存身份 |
| 失效响应 | 认证接口、显式登录入口与依赖登录的写操作入口返 401 `unauthenticated`；项目内只读资源仍返 404 `not_found`（[01-common.md](./01-common.md) §8） |
| 会话查询 | 返回 HTTP 200，响应体 `{ user_id, display_name, csrf_token }`，供刷新页面后重新取令牌；`csrf_token` 由服务端密钥与会话令牌确定性派生、同一会话内稳定，正常查询不写库也不轮换（历史会话哈希不匹配时一次性迁移为派生值哈希），规则见 §14.4；未登录返 401 `unauthenticated` |
| 登出响应 | 登出成功返回 HTTP 204、无响应体，并下发过期 Cookie；失败按 §14.4 / 登录态返回 401 或 403 |

### 14.4 CSRF

| 项 | 要求 |
|---|---|
| 适用范围 | 所有依赖 Cookie 鉴权的写操作（`POST` / `PUT` / `PATCH` / `DELETE`），包含登出 |
| 令牌 | 与会话绑定：`base64url(HMAC-SHA256(SESSION_SECRET, "csrf:" + 会话令牌))`，输出 256 bit；服务端只存其 SHA-256（`csrf_token_hash`），一会话一令牌且同一会话内稳定，不随会话查询轮换 |
| 下发 | 登录成功与注册成功的响应体返回；会话查询接口再次返回同一令牌 |
| 校验 | 请求头 `X-CSRF-Token` 必须存在，且其哈希等于该会话的 `csrf_token_hash` |
| 失败 | 缺失或不匹配一律 403 `forbidden`，不区分原因，不在响应里出现「CSRF」字样 |
| 豁免 | 登录、注册（此时尚无会话）与公开页读接口不校验；`SameSite` 是基础不是替代 |

### 14.5 限流

| 项 | 要求 |
|---|---|
| 对象 | 登录、注册两个接口；其它接口不在本次范围内 |
| 维度 | 注册按来源 IP 计数；登录按「来源 IP」与「规范化邮箱」双维度计数，任一维度超阈值即拒绝 |
| 窗口 | 15 分钟滚动窗口；登录失败也计数，避免「只算成功」被用于撞库 |
| 阈值 | 登录：同一来源 IP 15 分钟内 20 次尝试，或同一规范化邮箱 15 分钟内 10 次失败；注册：同一来源 IP 15 分钟内 5 次尝试。达到阈值即拒绝，阈值常量集中在配置层，不写死在调用点 |
| 响应 | 429 `rate_limited`，文案中性，不带剩余次数、不带账号是否存在的信息 |
| 位置 | 服务端集中计数；禁止只在前端节流（[07-engineering-standards.md](./07-engineering-standards.md) §7） |
| 存储 | MVP 为**单实例进程内存**：`server/auth/rate-limit.ts` 的窗口计数保存在本进程 `Map` 内，进程重启即清零；键数上限默认 10000（配置项 `RATE_LIMIT_MAX_KEYS`），超限时先清理窗口已过期的桶、仍超限按最早写入淘汰，防止伪造键导致内存无界增长。**实现约束**：多实例部署必须改用共享存储（Redis 或数据库表）后再上线多副本，否则各实例独立计数，阈值等效放大 N 倍（N = 实例数）；迁移共享存储前只允许单实例部署通过验收 |
| 来源 IP | 仅信任可信代理链写入的地址：取 `X-Forwarded-For` 从右数第 `TRUSTED_PROXY_HOPS` 个地址（配置项，默认 1），缺失时回落 `X-Real-IP`，格式非法或均缺失时记 `unknown`；禁止取 `X-Forwarded-For` 首项，客户端可任意伪造首项绕过 IP 维度限流 |

### 14.6 认证服务函数

服务入口以 `server/auth/index.ts` 的导出为准，下表与当前导出逐一核对。服务函数只接收 `AuthContext` 并返回 `AuthOutcome`（成功值或业务码），不组装 HTTP 响应与 Cookie（[07-engineering-standards.md](./07-engineering-standards.md) §3）。其余导出（配置、密码、令牌、CSRF、限流、上下文）为支撑组件，不是对外服务入口。

| 能力 | 导出函数 | 返回 / 语义 | 依据 |
|---|---|---|---|
| 注册 | `register` | `AuthOutcome<IssuedSession>`；建账号 + 建会话，写入 `email_verified_at` | §14.1 |
| 登录 | `login` | `AuthOutcome<IssuedSession>`；失败统一 `invalid_credentials`，成功新建会话 | §14.2、§14.3 |
| 会话查询 | `getCurrentSession` | `AuthOutcome<CurrentSession>`；返回当前身份与确定性派生的 CSRF 令牌（不轮换、不写库） | §14.3、§14.4 |
| 登出 | `logout` | `AuthOutcome<{ sessionId }>`；先判会话后校验 CSRF，撤销当前会话 | §14.3、§14.4 |
| 签发（issue） | `issueSession` | `IssuedSession`；按绝对有效期 30 天新建会话 | §14.3 |
| 校验（validate） | `validateSession` | `AuthOutcome<SessionIdentity>`；按 `token_hash` 查会话并判未过期且未撤销 | §14.3 |
| 轮换（rotate） | `rotateSession` | `AuthOutcome<IssuedSession>`；同事务撤销旧会话行并签发新会话 | §14.3 |
| 撤销（revoke） | `revokeSession` | `AuthOutcome<{ sessionId }>`；撤销令牌对应的当前会话 | §14.3 |
| 修改密码 | `changePassword` | `AuthOutcome<{ userId, revokedSessions }>`；校验当前密码与新密码策略，成功后撤销其他会话、保留当前会话 | §14.2 |

- 修改密码已按 §14.2 交付，入口见上表 `changePassword`；只保留当前会话，不重发 Cookie。
- 认证接口成功响应：注册、登录、会话查询均返回 HTTP 200，体为 `{ user_id, display_name, csrf_token }`；注册与登录另通过 `Set-Cookie` 下发 `ms_session`；登出返回 HTTP 204 无响应体并清除 Cookie。
- 认证错误信封遵循 [01-common.md](./01-common.md) §7。当前契约无 5xx 业务码；5xx 兜底属 `待定` 项，由技术负责人在 API 路由模块验收前决策，决策前实现不得伪造业务码。

