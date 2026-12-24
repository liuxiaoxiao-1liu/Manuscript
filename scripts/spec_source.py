"""从 docs/dev 提取机器可读的契约数据。

单一来源：docs/dev/01-common.md（枚举与错误码）、docs/dev/02-backend.md（状态转移）。
本模块只读文档，不写任何文件；生成与校验由 gen-contracts.py 与 check-docs.py 调用。
"""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEV = ROOT / "docs" / "dev"

EXPECTED = {
    "states": 8,
    "events": 17,
    "errors": 20,
    "transitions": 22,
    "roles": 4,
    "invite_roles": 2,
    "source_types": 2,
}


def _read(name: str) -> str:
    return (DEV / name).read_text(encoding="utf-8")


def _section(text: str, start: str, end: str | None = None) -> str:
    """按标题切分文档；标题缺失时抛出可读错误，避免裸 IndexError。"""
    if start not in text:
        raise ValueError(f"文档缺少章节标题：{start}")
    block = text.split(start, 1)[1]
    if end is not None:
        if end not in block:
            raise ValueError(f"文档章节 {start} 内缺少结束标记：{end}")
        block = block.split(end, 1)[0]
    return block


def _find_line(block: str, keyword: str, section: str) -> str:
    for line in block.splitlines():
        if keyword in line:
            return line
    raise ValueError(f"章节 {section} 内缺少包含 {keyword} 的行")


def parse_roles(common: str):
    block = _section(common, "## 2. 角色模型", "## 3.")
    line = _find_line(block, "`OWNER`", "## 2. 角色模型")
    return re.findall(r"`([A-Z_]+)`", line)


def parse_invite_roles(backend: str):
    """解析 02 §7 中邀请可授予的角色集合。

    文档明示「邀请可授予的角色集合：`AUTHOR`、`REVIEWER`」；顺序即文档顺序。
    生成物与库级 invite_role 枚举共用这一份，禁止代码再从 PROJECT_ROLE 切片推导（AGENTS.md D-10）。
    """
    block = _section(backend, "## 7. 邀请", "## 8.")
    line = _find_line(block, "邀请可授予的角色集合", "## 7. 邀请")
    if "邀请可授予的角色集合：" not in line:
        raise ValueError("02 §7 缺少「邀请可授予的角色集合：」行")
    segment = line.split("邀请可授予的角色集合：", 1)[1].split("；")[0]
    return re.findall(r"`([A-Z_]+)`", segment)


def parse_thread_status(backend: str):
    match = re.search(r"`status` 仅 `([a-z_]+)` / `([a-z_]+)`", backend)
    return [match.group(1), match.group(2)] if match else []


def parse_source_types(backend: str):
    """解析 02 §2.1.1 中 `paragraph_versions.source_type` 的取值域。

    取值写在表格的「约束」列：`CHECK ∈ {`branch_commit`, `main_revision`}`。
    顺序即文档顺序，生成物与库级 CHECK 共用这一份，禁止代码再写第二份（AGENTS.md D-10）。
    """
    section = "#### 2.1.1 表 `paragraph_versions`"
    block = _section(backend, section, "唯一索引与外键索引")
    line = _find_line(block, "`source_type`", section)
    if "CHECK" not in line:
        raise ValueError(f"章节 {section} 的 source_type 行缺少 CHECK 约束")
    return re.findall(r"`([a-z_]+)`", line.split("CHECK", 1)[1])


def parse_states(common: str):
    block = _section(common, "## 4. 状态枚举", "**关闭来源")
    rows = re.findall(r"^\| `([a-z_]+)` \| ([^|]+) \| ([^|]+) \|", block, re.M)
    return [{"value": v, "label": label.strip(), "desc": desc.strip()} for v, label, desc in rows]


def parse_close_reasons(common: str):
    block = _section(common, "**关闭来源 `close_reason`**", "**通知事件")
    rows = re.findall(r"^\| `([a-z_]+)` \| ([^|]+) \|", block, re.M)
    return [{"value": v, "label": label.strip()} for v, label in rows]


def parse_events(common: str):
    rest = _section(common, "**通知事件 `event_type`**")
    for line in rest.splitlines():
        if line.strip().startswith("`"):
            return re.findall(r"`([a-z_]+)`", line)
    raise ValueError("01 §4 通知事件列表缺失")


def parse_permanent_events(common: str):
    """解析 01 §4 中 permanent = true 的事件清单。"""
    block = _section(common, "**通知事件 `event_type`**", "## 5.")
    line = _find_line(block, "permanent = true", "01 §4 通知事件")
    return re.findall(r"`([a-z_]+)`", line)


def parse_backend_event_flags(backend: str):
    """解析 02 §6 表格的 permanent 列（是 / 否），返回逐事件标记。"""
    block = _section(backend, "## 6. 通知与 outbox", "## 7.")
    flags = []
    for line in block.splitlines():
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if len(cells) < 3 or cells[2] not in ("是", "否"):
            continue
        for event_type in re.findall(r"`([a-z_]+)`", cells[0]):
            flags.append({"type": event_type, "permanent": cells[2] == "是"})
    return flags


def parse_errors(common: str):
    """解析 01 §8 的错误码表，含「认证与会话」子表。

    同一业务码可出现在多行（如 forbidden、invalid_request），按 code 合并场景。
    401 / 429 与 400 / 403 / 404 / 409 / 410 同为合法业务码状态。
    """
    http_codes = ("400", "401", "403", "404", "409", "410", "429")
    block = _section(common, "## 8. 错误码", "## 9.")
    merged: dict[str, dict] = {}
    for line in block.splitlines():
        cells = [c.strip() for c in line.split("|")]
        if len(cells) < 5 or cells[2] not in http_codes:
            continue
        m = re.search(r"`([a-z_]+)`", cells[3])
        if not m:
            continue
        code = m.group(1)
        scene = cells[1]
        if code in merged:
            merged[code]["scenes"].append(scene)
        else:
            merged[code] = {"code": code, "http": int(cells[2]), "scenes": [scene]}
    return list(merged.values())


def parse_transitions(backend: str):
    block = _section(backend, "## 3. 状态转移落地", "## 4.")
    return re.findall(r"^\| (T\d+[a-z]?) \|", block, re.M)


def parse_qa_transitions(qa: str):
    block = _section(qa, "## 4. 状态转移矩阵", "## 5.")
    ids = re.findall(r"^\| (T\d+[a-z]?|N\d+)", block, re.M)
    return ids


def _parse_all(common: str, backend: str, qa: str) -> dict:
    return {
        "source": ["docs/dev/01-common.md", "docs/dev/02-backend.md"],
        "states": parse_states(common),
        "close_reasons": parse_close_reasons(common),
        "event_types": parse_events(common),
        "permanent_events": parse_permanent_events(common),
        "event_permanence": parse_backend_event_flags(backend),
        "error_codes": parse_errors(common),
        "roles": parse_roles(common),
        "invite_roles": parse_invite_roles(backend),
        "thread_status": parse_thread_status(backend),
        "source_types": parse_source_types(backend),
        "transitions": parse_transitions(backend),
        "qa_transitions": sorted(set(parse_qa_transitions(qa))),
    }


def _collect_problems(data) -> list[str]:
    problems = []
    counts = (
        ("状态数量", "states", "states"),
        ("事件类型数量", "event_types", "events"),
        ("错误码数量", "error_codes", "errors"),
        ("转移数量", "transitions", "transitions"),
        ("角色数量", "roles", "roles"),
        ("邀请角色数量", "invite_roles", "invite_roles"),
        ("内容来源类型数量", "source_types", "source_types"),
    )
    for label, data_key, expected_key in counts:
        if len(data[data_key]) != EXPECTED[expected_key]:
            problems.append(f"{label} {len(data[data_key])}，期望 {EXPECTED[expected_key]}")
    if len(data["thread_status"]) != 2:
        problems.append(f"讨论串状态数量 {len(data['thread_status'])}，期望 2")
    backend_permanent = [f["type"] for f in data["event_permanence"] if f["permanent"]]
    if sorted(backend_permanent) != sorted(data["permanent_events"]):
        problems.append("02 §6 的 permanent 事件集合与 01 §4 不一致")
    if sorted(f["type"] for f in data["event_permanence"]) != sorted(data["event_types"]):
        problems.append("02 §6 的通知事件表格与 01 §4 事件清单不一致")
    return problems


def collect():
    """返回 (data, problems)。problems 非空表示文档本身不完整。"""
    data = _parse_all(_read("01-common.md"), _read("02-backend.md"), _read("05-qa.md"))
    return data, _collect_problems(data)


def render_json(data) -> str:
    import json

    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def _render_value_blocks(data) -> str:
    def arr(name, values):
        body = ",\n".join(f'  "{v}"' for v in values)
        return f"export const {name} = [\n{body},\n] as const;"

    def union(name, source):
        return f"export type {name} = (typeof {source})[number];"

    reasons = [r["value"] for r in data["close_reasons"] if r["value"] != "null"]
    blocks = []
    for name, union_name, values in [
        ("MR_STATUS", "MrStatus", [s["value"] for s in data["states"]]),
        ("CLOSE_REASON", "CloseReasonValue", reasons),
        ("EVENT_TYPE", "EventType", data["event_types"]),
        ("PROJECT_ROLE", "ProjectRole", data["roles"]),
        ("INVITE_ROLE", "InviteRole", data["invite_roles"]),
        ("THREAD_STATUS", "ThreadStatus", data["thread_status"]),
        ("SOURCE_TYPE", "SourceType", data["source_types"]),
        ("ERROR_CODE", "ErrorCode", [e["code"] for e in data["error_codes"]]),
        ("TRANSITION_ID", "TransitionId", data["transitions"]),
    ]:
        blocks.append(arr(name, values))
        blocks.append(union(union_name, name))
        if name == "CLOSE_REASON":
            blocks.append("export type CloseReason = CloseReasonValue | null;")
    return "\n\n".join(blocks) + "\n"


def render_ts(data) -> str:
    meta = ",\n".join(
        f'  {{ value: "{s["value"]}", label: "{s["label"]}", desc: "{s["desc"]}" }}'
        for s in data["states"]
    )
    http = ",\n".join(f'  {e["code"]}: {e["http"]}' for e in data["error_codes"])

    return f'''// 本文件由 scripts/gen-contracts.py 生成，禁止手工修改。
// 数据源：{", ".join(data["source"])}
// 重新生成：python3 scripts/gen-contracts.py

{_render_value_blocks(data)}

export interface MrStatusMeta {{
  value: MrStatus;
  label: string;
  desc: string;
}}

export const MR_STATUS_META: readonly MrStatusMeta[] = [
{meta},
];

export const ERROR_HTTP: Readonly<Record<ErrorCode, number>> = {{
{http},
}};
'''
