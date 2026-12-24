#!/usr/bin/env python3
"""文档与契约一致性检查。

用途：在每次改动文档或代码后运行，拦截文档漂移与契约漂移。
用法：python3 scripts/check-docs.py
退出码：0 通过，1 失败。
"""

import os
import re
import sys
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import spec_source

ROOT = spec_source.ROOT
DOCS = spec_source.DEV
AGENTS = ROOT / "AGENTS.md"
README = DOCS / "README.md"
CONTRACTS = ROOT / "contracts"

FORBIDDEN_TOKENS = ["permission-spec"]

REQUIRED_SECTIONS = {
    "01-common.md": [
        "## 2. 角色模型",
        "## 4. 状态枚举",
        "## 5. 资源可见性矩阵",
        "## 6. 五条不变量",
        "## 8. 错误码",
    ],
    "02-backend.md": [
        "## 3. 状态转移落地",
        "## 5. 合并链路",
        "## 6. 通知与 outbox",
        "## 12. 后端自检清单",
    ],
    "03-frontend.md": [
        "## 2. 状态 × 身份 → 界面落点",
        "## 3. 按钮共存",
        "## 4. 路由与 404",
        "## 11. 错误码处理",
    ],
    "04-uiux.md": [
        "## 2. 主流程走查",
        "## 3. 文案表",
    ],
    "05-qa.md": [
        "## 3. 契约断言",
        "## 4. 状态转移矩阵",
        "## 9. 准出门禁",
    ],
    "07-engineering-standards.md": [
        "## 1. Git 与分支",
        "## 2. 提交与 PR",
        "## 6. API 契约",
        "## 10. 测试",
        "## 12. CI/CD 与发布闸门",
        "## 14. 前端安全",
        "## 18. 检查清单",
    ],
}

# 每个枚举必须出现在哪些文档里： (数据键, 取值字段或 None, 目标文档)
COVERAGE = {
    "状态": ("states", "value", ["02-backend.md", "03-frontend.md", "05-qa.md"]),
    "错误码": ("error_codes", "code", ["02-backend.md", "03-frontend.md", "05-qa.md"]),
    "事件类型": ("event_types", None, ["03-frontend.md"]),
}

results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))


@lru_cache(maxsize=None)
def read(path):
    return path.read_text(encoding="utf-8")


EXCLUDED_DIRS = {
    "node_modules",
    ".screenshots",
    ".next",
    "dist",
    "build",
    "coverage",
    ".venv",
    "venv",
}


@lru_cache(maxsize=1)
def md_files():
    """用 os.walk 剪枝被排除目录，避免 rglob 进入 node_modules / .next。"""
    found = []
    for current, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in EXCLUDED_DIRS]
        for name in files:
            if name.endswith(".md"):
                found.append(Path(current) / name)
    return tuple(sorted(found))


def check_links():
    count = 0
    bad = []
    for path in md_files():
        for link in re.findall(r"\]\(([^)]+)\)", read(path)):
            if link.startswith(("http://", "https://", "#")):
                continue
            target = (path.parent / link).resolve()
            count += 1
            if not target.exists():
                bad.append(f"{path.relative_to(ROOT)} -> {link}")
    record("相对链接", not bad, f"{count} 条" if not bad else f"失败 {len(bad)}: {bad}")


def check_rule_ids():
    ids = re.findall(r"\*\*([RDVFC])-(\d+)\*\*", read(AGENTS))
    bad = []
    if not ids:
        bad.append("未找到任何条款编号")
    seen = set()
    for prefix, num in ids:
        key = f"{prefix}-{num}"
        if key in seen:
            bad.append(f"重复 {key}")
        seen.add(key)
    for prefix in "RDVFC":
        nums = sorted(int(n) for p, n in ids if p == prefix)
        if not nums:
            bad.append(f"{prefix} 组为空")
            continue
        if nums != list(range(1, len(nums) + 1)):
            bad.append(f"{prefix} 组不连续: {nums}")
    record("条款编号", not bad, f"{len(ids)} 条" if not bad else "；".join(bad))


def check_registry():
    text = read(README)
    files = sorted(p for p in DOCS.glob("*.md") if p.name != "README.md")
    orphans = [p.name for p in files if p.name not in text]
    record("文档登记", not orphans, f"{len(files)} 份" if not orphans else f"未登记: {orphans}")


def check_sections():
    missing = []
    total = 0
    for name, sections in REQUIRED_SECTIONS.items():
        path = DOCS / name
        if not path.exists():
            missing.append(f"{name} 不存在")
            continue
        text = read(path)
        for sec in sections:
            total += 1
            if sec not in text:
                missing.append(f"{name}: {sec}")
    record("必填章节", not missing, f"{total} 个" if not missing else f"缺失: {missing}")


def check_enums(data):
    summary = (
        f"{len(data['states'])} 状态 / {len(data['error_codes'])} 错误码 / "
        f"{len(data['event_types'])} 事件"
    )
    missing = []
    for label, (key, field, targets) in COVERAGE.items():
        raw = data[key]
        values = [v[field] if field else v for v in raw] if field else list(raw)
        values = [v for v in values if v != "null"]
        for name in targets:
            text = read(DOCS / name)
            for v in values:
                if f"`{v}`" not in text:
                    missing.append(f"{name} 缺{label} {v}")
    record("枚举一致性", not missing, summary if not missing else "；".join(missing))


def check_transitions(data):
    backend = set(data["transitions"])
    qa_all = set(data["qa_transitions"])
    qa_t = {i for i in qa_all if i.startswith("T")}
    missing_in_qa = sorted(backend - qa_t)
    missing_in_backend = sorted(qa_t - backend)
    bad = []
    if missing_in_qa:
        bad.append(f"05 缺转移 {missing_in_qa}")
    if missing_in_backend:
        bad.append(f"02 缺转移 {missing_in_backend}")
    record(
        "转移一致性",
        not bad,
        f"{len(backend)} 条" if not bad else "；".join(bad),
    )


def check_contracts(data):
    targets = {
        "enums.json": spec_source.render_json(data),
        "enums.ts": spec_source.render_ts(data),
    }
    stale = []
    for name, expected in targets.items():
        path = CONTRACTS / name
        actual = read(path) if path.exists() else None
        if actual != expected:
            stale.append(name)
    record(
        "契约同步",
        not stale,
        f"{len(targets)} 个文件" if not stale else f"过期: {stale}，运行 python3 scripts/gen-contracts.py",
    )


def check_paths_and_tokens():
    bad = []
    for path in md_files():
        text = read(path)
        for token in FORBIDDEN_TOKENS:
            if token in text:
                bad.append(f"{path.relative_to(ROOT)} 含禁用词 {token}")
        for ref in re.findall(r"`([^`]*?\.md)`", text):
            if "/" not in ref:
                continue
            if not (ROOT / ref).exists():
                bad.append(f"{path.relative_to(ROOT)} 引用不存在的 {ref}")
    record("路径与禁用词", not bad, "通过" if not bad else "；".join(bad))


def main():
    if not AGENTS.exists():
        print("缺少 AGENTS.md")
        return 1

    try:
        data, problems = spec_source.collect()
    except (ValueError, KeyError, IndexError) as error:
        print(f"文档解析失败：{error}")
        return 1

    check_links()
    check_rule_ids()
    check_registry()
    check_sections()
    if problems:
        record("文档完整性", False, "；".join(problems))
    else:
        record("文档完整性", True, "计数与预期一致")
    check_enums(data)
    check_transitions(data)
    check_contracts(data)
    check_paths_and_tokens()

    print("文档一致性检查")
    failed = 0
    for i, (name, ok, detail) in enumerate(results, 1):
        mark = "通过" if ok else "失败"
        print(f"  [{i}/{len(results)}] {name:<10} {mark:<4} {detail}")
        if not ok:
            failed += 1
    print()
    print("结论：通过" if failed == 0 else f"结论：失败 {failed} 项")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
