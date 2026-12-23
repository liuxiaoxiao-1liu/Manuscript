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


def parse_roles(common: str):
    block = common.split("## 2. 角色模型")[1].split("## 3.")[0]
    line = next(l for l in block.splitlines() if "`OWNER`" in l)
    return re.findall(r"`([A-Z_]+)`", line)


def parse_invite_roles(backend: str):
    """解析 02 §7 中邀请可授予的角色集合。

    文档明示「邀请可授予的角色集合：`AUTHOR`、`REVIEWER`」；顺序即文档顺序。
    生成物与库级 invite_role 枚举共用这一份，禁止代码再从 PROJECT_ROLE 切片推导（AGENTS.md D-10）。
    """
    block = backend.split("## 7. 邀请")[1].split("## 8.")[0]
    line = next(l for l in block.splitlines() if "邀请可授予的角色集合" in l)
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
    block = backend.split("#### 2.1.1 表 `paragraph_versions`")[1].split("唯一索引与外键索引")[0]
    line = next(l for l in block.splitlines() if "`source_type`" in l)
    return re.findall(r"`([a-z_]+)`", line.split("CHECK")[1])


def parse_states(common: str):
    block = common.split("## 4. 状态枚举")[1].split("**关闭来源")[0]
    rows = re.findall(r"^\| `([a-z_]+)` \| ([^|]+) \| ([^|]+) \|", block, re.M)
    return [{"value": v, "label": label.strip(), "desc": desc.strip()} for v, label, desc in rows]


def parse_close_reasons(common: str):
    block = common.split("**关闭来源 `close_reason`**")[1].split("**通知事件")[0]
    rows = re.findall(r"^\| `([a-z_]+)` \| ([^|]+) \|", block, re.M)
    return [{"value": v, "label": label.strip()} for v, label in rows]


def parse_events(common: str):
    rest = common.split("**通知事件 `event_type`**")[1]
    line = next(l for l in rest.splitlines() if l.strip().startswith("`"))
    return re.findall(r"`([a-z_]+)`", line)


def parse_errors(common: str):
    """解析 01 §8 的错误码表，含「认证与会话」子表。

    同一业务码可出现在多行（如 forbidden、invalid_request），按 code 合并场景。
    401 / 429 与 400 / 403 / 404 / 409 / 410 同为合法业务码状态。
    """
    http_codes = ("400", "401", "403", "404", "409", "410", "429")
    block = common.split("## 8. 错误码")[1].split("## 9.")[0]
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
    block = backend.split("## 3. 状态转移落地")[1].split("## 4.")[0]
    return re.findall(r"^\| (T\d+[a-z]?) \|", block, re.M)


def parse_qa_transitions(qa: str):
    block = qa.split("## 4. 状态转移矩阵")[1].split("## 5.")[0]
    ids = re.findall(r"^\| (T\d+[a-z]?|N\d+)", block, re.M)
    return ids


def collect():
    """返回 (data, problems)。problems 非空表示文档本身不完整。"""
    common = _read("01-common.md")
    backend = _read("02-backend.md")
    qa = _read("05-qa.md")

    states = parse_states(common)
    reasons = parse_close_reasons(common)
    events = parse_events(common)
    errors = parse_errors(common)
    roles = parse_roles(common)
    invite_roles = parse_invite_roles(backend)
    thread_status = parse_thread_status(backend)
    transitions = parse_transitions(backend)
    source_types = parse_source_types(backend)
    qa_ids = parse_qa_transitions(qa)

    data = {
        "source": ["docs/dev/01-common.md", "docs/dev/02-backend.md"],
        "states": states,
        "close_reasons": reasons,
        "event_types": events,
        "error_codes": errors,
        "roles": roles,
        "invite_roles": invite_roles,
        "thread_status": thread_status,
        "source_types": source_types,
        "transitions": transitions,
        "qa_transitions": sorted(set(qa_ids)),
    }

    problems = []
    if len(states) != EXPECTED["states"]:
        problems.append(f"状态数量 {len(states)}，期望 {EXPECTED['states']}")
    if len(events) != EXPECTED["events"]:
        problems.append(f"事件类型数量 {len(events)}，期望 {EXPECTED['events']}")
    if len(errors) != EXPECTED["errors"]:
        problems.append(f"错误码数量 {len(errors)}，期望 {EXPECTED['errors']}")
    if len(transitions) != EXPECTED["transitions"]:
        problems.append(f"转移数量 {len(transitions)}，期望 {EXPECTED['transitions']}")
    if len(roles) != EXPECTED["roles"]:
        problems.append(f"角色数量 {len(roles)}，期望 {EXPECTED['roles']}")
    if len(invite_roles) != EXPECTED["invite_roles"]:
        problems.append(f"邀请角色数量 {len(invite_roles)}，期望 {EXPECTED['invite_roles']}")
    if len(thread_status) != 2:
        problems.append(f"讨论串状态数量 {len(thread_status)}，期望 2")
    if len(source_types) != EXPECTED["source_types"]:
        problems.append(f"内容来源类型数量 {len(source_types)}，期望 {EXPECTED['source_types']}")

    return data, problems


def render_json(data) -> str:
    import json

    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def render_ts(data) -> str:
    states = [s["value"] for s in data["states"]]
    reasons = [r["value"] for r in data["close_reasons"] if r["value"] != "null"]
    events = data["event_types"]
    errors = [e["code"] for e in data["error_codes"]]
    roles = data["roles"]
    invite_roles = data["invite_roles"]
    thread_status = data["thread_status"]
    source_types = data["source_types"]
    transitions = data["transitions"]

    def arr(name, values):
        body = ",\n".join(f'  "{v}"' for v in values)
        return f"export const {name} = [\n{body},\n] as const;\n"

    def union(name, source):
        return f"export type {name} = (typeof {source})[number];\n"

    meta = ",\n".join(
        f'  {{ value: "{s["value"]}", label: "{s["label"]}", desc: "{s["desc"]}" }}'
        for s in data["states"]
    )

    http = ",\n".join(f'  {e["code"]}: {e["http"]}' for e in data["error_codes"])

    return f'''// 本文件由 scripts/gen-contracts.py 生成，禁止手工修改。
// 数据源：{", ".join(data["source"])}
// 重新生成：python3 scripts/gen-contracts.py

{arr("MR_STATUS", states)}
{union("MrStatus", "MR_STATUS")}
{arr("CLOSE_REASON", reasons)}
{union("CloseReasonValue", "CLOSE_REASON")}
export type CloseReason = CloseReasonValue | null;

{arr("EVENT_TYPE", events)}
{union("EventType", "EVENT_TYPE")}
{arr("PROJECT_ROLE", roles)}
{union("ProjectRole", "PROJECT_ROLE")}
{arr("INVITE_ROLE", invite_roles)}
{union("InviteRole", "INVITE_ROLE")}
{arr("THREAD_STATUS", thread_status)}
{union("ThreadStatus", "THREAD_STATUS")}
{arr("SOURCE_TYPE", source_types)}
{union("SourceType", "SOURCE_TYPE")}
{arr("ERROR_CODE", errors)}
{union("ErrorCode", "ERROR_CODE")}
{arr("TRANSITION_ID", transitions)}
{union("TransitionId", "TRANSITION_ID")}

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
