## 约束确认

- 涉及状态：
- 涉及转移：
- 涉及错误码：
- 受影响不变量：
- 权威文档：

## 改动说明

背景：

方案：

影响面：

验证方式：

风险与回滚：

## 证据

- [ ] 验收四件套齐全（对照清单 / 命令与输出 / 未覆盖项 / 文档回写，见 AGENTS.md §3.2）
- [ ] 已运行 `python3 scripts/check-docs.py`，退出码为 0
- [ ] 枚举或错误码有变更时，已运行 `python3 scripts/gen-contracts.py` 并提交产物
- [ ] 自查清单已逐条确认（AGENTS.md §6、docs/dev/07-engineering-standards.md §18）
