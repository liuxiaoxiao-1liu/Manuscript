#!/usr/bin/env python3
"""从 docs/dev/06-design-system.md 的 frontmatter 生成设计令牌。

用法：
  python3 scripts/gen-tokens.py           # 生成 contracts/tokens.css 与 contracts/tokens.ts
  python3 scripts/gen-tokens.py --check    # 只校验是否与文档一致，不一致退出 1
"""

import argparse
import json
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "docs" / "dev" / "06-design-system.md"
OUT_DIR = ROOT / "contracts"

FONT_STACKS = {
    "Noto Serif": (
        '"Noto Serif", "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", ui-serif, Georgia, serif'
    ),
    "Inter": "Inter, ui-sans-serif, system-ui, sans-serif",
    "JetBrains Mono": '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
}
FONT_KEYS = {"Noto Serif": "serif", "Inter": "sans", "JetBrains Mono": "mono"}
REQUIRED = ("colors", "typography", "rounded", "spacing")


def load_tokens():
    text = SOURCE.read_text(encoding="utf-8")
    match = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not match:
        raise SystemExit("06-design-system.md 缺少 frontmatter")
    tokens = yaml.safe_load(match.group(1))
    missing = [key for key in REQUIRED if key not in tokens]
    if missing:
        raise SystemExit(f"frontmatter 缺少：{', '.join(missing)}")
    return tokens


def css_declarations(tokens) -> str:
    lines = []
    for name, value in tokens["colors"].items():
        lines.append(f"  --color-{name}: {value};")
    lines.append("")
    for family, key in FONT_KEYS.items():
        lines.append(f"  --font-{key}: {FONT_STACKS[family]};")
    lines.append("")
    for name, spec in tokens["typography"].items():
        if spec["fontFamily"] not in FONT_KEYS:
            raise SystemExit(f"未知字体族：{spec['fontFamily']}")
        lines.append(f"  --text-{name}: {spec['fontSize']};")
        lines.append(f"  --text-{name}--line-height: {spec['lineHeight']};")
        lines.append(f"  --text-{name}--font-weight: {spec['fontWeight']};")
        if "letterSpacing" in spec:
            lines.append(f"  --text-{name}--letter-spacing: {spec['letterSpacing']};")
    lines.append("")
    for name, value in tokens["rounded"].items():
        suffix = "" if name == "DEFAULT" else f"-{name}"
        lines.append(f"  --radius{suffix}: {value};")
    lines.append("")
    for name, value in tokens["spacing"].items():
        key = name[len("space-") :] if name.startswith("space-") else name
        lines.append(f"  --spacing-{key}: {value};")
    return "\n".join(lines)


def render_css(tokens) -> str:
    header = (
        "/* 本文件由 scripts/gen-tokens.py 从 docs/dev/06-design-system.md 生成，禁止手工修改。 */\n\n"
    )
    return f"{header}@theme {{\n{css_declarations(tokens)}\n}}\n"


def render_ts(tokens) -> str:
    payload = {
        "colors": tokens["colors"],
        "fonts": {key: FONT_STACKS[family] for family, key in FONT_KEYS.items()},
        "typography": tokens["typography"],
        "rounded": tokens["rounded"],
        "spacing": tokens["spacing"],
    }
    body = json.dumps(payload, ensure_ascii=False, indent=2)
    header = (
        "// 本文件由 scripts/gen-tokens.py 从 docs/dev/06-design-system.md 生成，禁止手工修改。\n"
        "// 重新生成：python3 scripts/gen-tokens.py\n\n"
    )
    return f"{header}export const DESIGN_TOKENS = {body} as const;\n\nexport type DesignTokens = typeof DESIGN_TOKENS;\n"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="从 06 设计文档生成或校验设计令牌")
    parser.add_argument("--check", action="store_true", help="只校验是否与文档一致，不写文件")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    tokens = load_tokens()
    targets = {"tokens.css": render_css, "tokens.ts": render_ts}
    check = args.check
    stale = []

    for name, render in targets.items():
        path = OUT_DIR / name
        expected = render(tokens)
        if check:
            actual = path.read_text(encoding="utf-8") if path.exists() else None
            if actual != expected:
                stale.append(name)
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(expected, encoding="utf-8")
            print(f"写入 {path.relative_to(ROOT)}")

    if check:
        if stale:
            print("设计令牌与文档不一致：" + "、".join(stale))
            print("运行 python3 scripts/gen-tokens.py 重新生成")
            return 1
        print("设计令牌与文档一致")
        return 0

    print(
        "生成完成："
        f"{len(tokens['colors'])} 颜色 / {len(tokens['typography'])} 字体样式 / "
        f"{len(tokens['rounded'])} 圆角 / {len(tokens['spacing'])} 间距"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
