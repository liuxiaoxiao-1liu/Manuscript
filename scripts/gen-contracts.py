#!/usr/bin/env python3
"""从文档生成代码侧契约常量。

用法：
  python3 scripts/gen-contracts.py           # 生成 contracts/enums.json 与 contracts/enums.ts
  python3 scripts/gen-contracts.py --check    # 只校验是否与文档一致，不一致退出 1
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import spec_source

OUT_DIR = spec_source.ROOT / "contracts"
TARGETS = {
    "enums.json": spec_source.render_json,
    "enums.ts": spec_source.render_ts,
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="从文档生成或校验代码侧契约常量")
    parser.add_argument("--check", action="store_true", help="只校验是否与文档一致，不写文件")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        data, problems = spec_source.collect()
    except (ValueError, KeyError, IndexError) as error:
        print(f"解析文档失败：{error}")
        return 1
    if problems:
        print("文档本身不完整，先修文档：")
        for p in problems:
            print(f"  - {p}")
        return 1

    check = args.check
    stale = []

    for name, render in TARGETS.items():
        path = OUT_DIR / name
        expected = render(data)
        if check:
            actual = path.read_text(encoding="utf-8") if path.exists() else None
            if actual != expected:
                stale.append(name)
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(expected, encoding="utf-8")
            print(f"写入 {path.relative_to(spec_source.ROOT)}")

    if check:
        if stale:
            print("契约与文档不一致：" + "、".join(stale))
            print("运行 python3 scripts/gen-contracts.py 重新生成")
            return 1
        print("契约与文档一致")
        return 0

    print(
        "生成完成："
        f"{len(data['states'])} 状态 / {len(data['close_reasons'])} 关闭来源 / "
        f"{len(data['event_types'])} 事件 / {len(data['error_codes'])} 错误码 / "
        f"{len(data['transitions'])} 转移"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
