---
name: Ink on Wallpaper
colors:
  surface: '#141d18'
  surface-dim: '#0f1713'
  surface-bright: '#1b271f'
  surface-container-lowest: 'rgba(9, 16, 12, 0.42)'
  surface-container-low: 'rgba(255, 255, 255, 0.07)'
  surface-container: 'rgba(255, 255, 255, 0.10)'
  surface-container-high: 'rgba(255, 255, 255, 0.14)'
  surface-container-highest: 'rgba(255, 255, 255, 0.18)'
  on-surface: '#f5f1e3'
  on-surface-variant: 'rgba(240, 236, 220, 0.80)'
  inverse-surface: '#f5f1e3'
  inverse-on-surface: '#1e1c18'
  outline: 'rgba(242, 238, 224, 0.42)'
  outline-variant: 'rgba(242, 238, 224, 0.24)'
  surface-tint: '#e8b79e'
  primary: '#f1ecdc'
  on-primary: '#1e1c18'
  primary-container: '#fbf8ec'
  on-primary-container: '#1e1c18'
  inverse-primary: '#e8b79e'
  secondary: '#e08a6a'
  on-secondary: '#1e1c18'
  secondary-container: '#c25c3f'
  on-secondary-container: '#1e1c18'
  tertiary: '#c25c3f'
  on-tertiary: '#1e1c18'
  tertiary-container: '#963c2a'
  on-tertiary-container: '#f8d9cc'
  error: '#e49278'
  on-error: '#1e1c18'
  error-container: 'rgba(150, 60, 42, 0.38)'
  on-error-container: '#f8d9cc'
  primary-fixed: 'rgba(62, 90, 54, 0.42)'
  primary-fixed-dim: 'rgba(62, 90, 54, 0.58)'
  on-primary-fixed: '#d3e4c2'
  on-primary-fixed-variant: '#bfd4af'
  secondary-fixed: 'rgba(126, 46, 30, 0.42)'
  secondary-fixed-dim: 'rgba(150, 60, 42, 0.55)'
  on-secondary-fixed: '#f6cfc0'
  on-secondary-fixed-variant: '#f8d9cc'
  tertiary-fixed: 'rgba(228, 146, 120, 0.18)'
  tertiary-fixed-dim: 'rgba(228, 146, 120, 0.30)'
  on-tertiary-fixed: '#f3bba7'
  on-tertiary-fixed-variant: '#f3bba7'
  background: '#141d18'
  on-background: '#f5f1e3'
  surface-variant: 'rgba(255, 255, 255, 0.07)'
  diff-add-bg: 'rgba(80, 112, 72, 0.40)'
  diff-add-fg: '#dcebcf'
  diff-del-bg: 'rgba(150, 60, 42, 0.38)'
  diff-del-fg: '#f8d9cc'
typography:
  headline-lg:
    fontFamily: Noto Serif
    fontSize: 36px
    fontWeight: '600'
    lineHeight: 44px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Noto Serif
    fontSize: 28px
    fontWeight: '600'
    lineHeight: 36px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Noto Serif
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Noto Serif
    fontSize: 20px
    fontWeight: '500'
    lineHeight: 28px
  manuscript-body:
    fontFamily: Noto Serif
    fontSize: 18px
    fontWeight: '400'
    lineHeight: 30px
  title-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.01em
  code-sm:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 18px
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  gutter: 1.5rem
  margin: 2rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
---

# 06 视觉设计规范

顶部 frontmatter 是机器可读的设计令牌，实现时优先取用；正文描述的是设计意图与用法，出现冲突时以 frontmatter 为准。英文正文保留，便于与设计工具导出的 token 名一一对应；如需中文化，另行提出。

## Brand & Style

The theme is **Ink on Wallpaper**（文字嵌入壁纸）: a full-bleed photographic wallpaper (morning mist in a cedar forest) is the canvas, and every piece of interface type sits directly on it. A dark translucent scrim keeps the photograph visible while carrying ivory text; cards, inputs, and navigation are thin glass panels with ivory-alpha hairlines rather than opaque sheets.

The emotional tone stays editorial and unhurried—serif headings, calm hierarchy, warm paper-in-the-dark ink—while the workspace controls keep the structured clarity of a B2B tool. No white cards, no solid paper backgrounds, no green brand fills remain: the wallpaper is always part of the picture.

## Colors

- **Wallpaper & Scrim:** The page background is the wallpaper asset (`/wallpaper.webp`, desktop 16:9, centered `38%`, `cover`) covered by a dark scrim from `rgba(8, 14, 11, 0.44)` to `rgba(8, 14, 11, 0.32)` (`surface` is the opaque fallback `#141D18`). Glass panels are dark translucency (`surface-container-lowest`, `rgba(9, 16, 12, 0.42)`) with backdrop blur, so the photograph keeps showing through.
- **Ink:** Primary text is ivory `#F5F1E3` (`on-surface`); secondary text is ivory at 80% (`on-surface-variant`, `rgba(240, 236, 220, 0.80)`); hairlines are ivory at 24% (`outline-variant`) and stronger borders at 42% (`outline`).
- **Primary (`#F1ECDC`, token `primary`):** Primary actions are solid ivory with dark ink label `#1E1C18` (`on-primary`), echoing the brightest paper in the dark room. Hover uses `primary-container` (`#FBF8EC`). Links also use ivory with an underline.
- **Secondary / Accent (`#E08A6A`, token `secondary`):** Warm clay for conflict, destructive, and emphasis text; the stronger step is `tertiary` (`#C25C3F`), deep clay container is `tertiary-container` (`#963C2A`). Chip-red and destructive alerts use the translucent `secondary-fixed` pair (`rgba(126, 46, 30, 0.42)` on `#F6CFC0`).
- **Semantic surfaces:** `primary-fixed` / `primary-fixed-dim` are translucent moss tints (`rgba(62, 90, 54, 0.42)` / `0.58`) with pale sage text `#D3E4C2`; `secondary-fixed` / `secondary-fixed-dim` are the translucent clay tints above; `tertiary-fixed` is a light coral wash for subtle highlights. Neutral chips use translucent white steps (`surface-container-*`, 7%–18%).
- **Semantic Diffs:** Additions use `diff-add-bg` (`rgba(80, 112, 72, 0.40)`) with `diff-add-fg` (`#DCEBCF`); deletions use `diff-del-bg` (`rgba(150, 60, 42, 0.38)`) with `diff-del-fg` (`#F8D9CC`). Diff blocks may only use the four `diff-*` tokens.

## Typography

This design system establishes a clear typographic separation between **literary content** and **workspace controls**:

- **Editorial & Manuscript (`Noto Serif`):** Used for manuscript titles, section headings, and long-form reading/editing bodies (`manuscript-body` at 18px/30px for optimal literary readability).
- **UI & Navigation (`Inter`):** Used for all B2B SaaS controls, sidebars, pull request metadata, and inline comment threads.
- **Version Control (`JetBrains Mono`):** Used strictly for branch names, commit hashes, version numbers, and diff line numbers.

## Layout & Spacing

The workspace uses a **12-column fluid grid** optimized for desktop-first editorial workflows, with a `1.5rem` (24px) gutter and `2rem` (32px) outer canvas margins.

- **Desktop (>= 1024px):** Supports a three-pane layout—a collapsible repository/branch sidebar (2–3 columns), a central manuscript or diff canvas (6–7 columns, capped at 72ch for optimal reading measure), and a right-hand inline review/commentary rail (3 columns).
- **Tablet (768px–1023px):** Collapses the left sidebar into a drawer while keeping the manuscript and review rail side by side.
- **Mobile (< 768px):** Stacks into a single-column reading view with `1rem` outer margins; inline comments open in a bottom sheet.

## Elevation & Depth

Hierarchy is conveyed by **translucency and ivory-alpha lines**, not by shadows. Layer order from back to front: wallpaper → scrim (`rgba(8, 14, 11, 0.44→0.32)`) → glass panels (`rgba(9, 16, 12, 0.42)` with `backdrop-blur`) → hairline border (`1px` `outline-variant`) → content. Popovers and overlays use the same glass recipe; drop shadows are removed from cards.

## Shapes

A **Soft (`1`)** shape language (`0.25rem` / 4px base radius, `0.5rem` / 8px for larger containers) balances the crispness of printed pages with the approachability of modern SaaS tools. Avoid pill-shaped buttons or overly rounded cards, as sharper corners reinforce editorial precision and structured alignment.

## Components

- **Buttons:** Primary actions use solid ivory (`#F1ECDC`, token `primary`) with dark ink text (`#1E1C18`, token `on-primary`) and `0.25rem` radius; hover steps to `#FBF8EC` (`primary-container`). Secondary actions use a light glass fill (`rgba(255, 255, 255, 0.07)`, token `surface-container-low`) with a `1px` ivory border (`outline`, 42%) and ivory text. Destructive or conflict actions use clay (`#E08A6A`, token `secondary`) with dark ink text.
- **Chips & Branch Badges:** Branch names and version tags use `JetBrains Mono` (`code-sm`) inside translucent glass pills (`rgba(255, 255, 255, 0.07)`–`0.10`) with a `1px` ivory-alpha border. Status chips use the translucent semantic pairs (`primary-fixed*` moss / `secondary-fixed*` clay / neutral white steps).
- **Lists & Version History:** Commit and pull request lists use clean `1px` ivory-alpha dividers (`outline-variant`), displaying commit hash, author, timestamp, and a concise summary without heavy card wrappers.
- **Checkboxes & Radio Buttons:** Minimal `1px` ivory-alpha borders with ivory (`#F1ECDC`, token `primary`) or clay active fills on the glass surface.
- **Input Fields:** Translucent glass fill (`rgba(255, 255, 255, 0.07)`, token `surface-container-low`), `1px` ivory border (`outline-variant`), ivory text, and a focused ivory ring (`primary`).
- **Cards:** Dark glass containers (`surface-container-lowest`, `rgba(9, 16, 12, 0.42)`) with `1px` `outline-variant` borders, `backdrop-blur`, and `1.5rem` (`space-lg`) internal padding.
- **Inline Diff & Review Blocks:** Manuscript diffs highlight additions with `diff-add-bg` / `diff-add-fg` and deletions with `diff-del-bg` / `diff-del-fg`, with inline comment threads anchored directly to highlighted text passages in the right-hand rail.

## 令牌定稿

定稿依据：顶部 frontmatter 是唯一可生成的令牌源，正文只描述设计意图；正文与 frontmatter 冲突时一律以 frontmatter 为准。该收口方式与令牌单一来源、代码生成的治理要求一致，见 [07-engineering-standards.md](./07-engineering-standards.md) §11.1「单一来源」「代码生成」「命名」。

### v1.2 主题切换：文字嵌入壁纸（2026-12-24）

决策人：设计负责人。v1.1 的 Editorial Precision（纸面白底、森林绿主色）取值整体作废，由本版令牌替代；历史见文末变更记录。令牌键名保持不变，只替换取值，代码侧无需改类名，仅按视觉需要给玻璃容器补 `backdrop-blur`。

| 层 | 令牌 | 取值 | 用途 |
|---|---|---|---|
| 画布 | `surface` / `background` | `#141D18` | 壁纸回退底色与页面底色 |
| 玻璃面 | `surface-container-lowest` | `rgba(9, 16, 12, 0.42)` | 卡片、面板、导航、弹窗（配 `backdrop-blur`） |
| 透明白阶 | `surface-container-low` … `highest` | 7% / 10% / 14% / 18% 白 | 输入框、芯片、次级面、悬停 |
| 文字 | `on-surface` / `on-surface-variant` | `#F5F1E3` / `rgba(240, 236, 220, 0.80)` | 主文本 / 次级文本 |
| 描边 | `outline` / `outline-variant` | 象牙 42% / 24% | 强边框 / 细线 |
| 主按钮 | `primary` / `on-primary` / `primary-container` | `#F1ECDC` / `#1E1C18` / `#FBF8EC` | 米白实底主按钮与链接 |
| 强调与危险 | `secondary` / `tertiary` / `tertiary-container` | `#E08A6A` / `#C25C3F` / `#963C2A` | 冲突、破坏性、暖陶强调 |
| 状态面 | `primary-fixed*` / `secondary-fixed*` | 苔绿 42%·58% / 陶红 42%·55% 透明底 | 通过类 / 冲突类状态与警示 |
| 差分 | `diff-add-bg` / `diff-add-fg` / `diff-del-bg` / `diff-del-fg` | 见上 | 行内 diff 专用 |

对比度（WCAG 2.1，正常文本阈值 4.5:1，按 `surface-container-lowest` 叠在 `surface` 上的合成色计算）：`on-surface` / 玻璃面 16.05:1；`on-surface-variant` / 玻璃面 10.07:1；`on-primary` / `primary` 14.40:1；`on-secondary` / `secondary` 6.49:1；`diff-add-fg` / `diff-add-bg` 9.61:1；`diff-del-fg` / `diff-del-bg` 10.38:1；`on-primary-fixed` / `primary-fixed` 9.93:1。

### 影响面扫描（v1.2）

- 代码中无硬编码 hex / rgba / px 魔法色值（`app/` 与 `tests/` 扫描结果 0 处），所有颜色走语义令牌类，无需改类名即可换肤。
- 生成物：`contracts/tokens.css`、`contracts/tokens.ts` 由 `scripts/gen-tokens.py` 重新生成。
- 全局：`app/globals.css` 增加壁纸背景与 scrim；壁纸资产入库于 `public/wallpaper.webp`（WebP 压缩，移动端背景改 `scroll` 避免重绘，`prefers-reduced-motion` 关闭装饰动画）。字体资产：Inter / JetBrains Mono 的 latin 子集自托管于 `app/fonts/`（`next/font/local` 加载），中文标题/正文按字体栈回退到系统 `"Noto Serif CJK SC"` / `"Source Han Serif SC"` / `"Songti SC"`。
- 组件：`Card`、`Button`、`AppNav`、`Chip`、`StatusChip` 及各处输入框类按本版 §Components 调整玻璃底、边框与 `backdrop-blur`。

## 令牌与组件治理

三层令牌结构、单一来源与代码生成、硬编码扫描、组件 API 设计、语义化版本、可访问性与视觉回归，见 [07-engineering-standards.md](./07-engineering-standards.md) §11。

## 变更记录

| 版本 | 日期 | 内容 |
|---|---|---|
| v1.2 | 2026-12-24 | 主题整体切换为「文字嵌入壁纸 / Ink on Wallpaper」：壁纸满屏 + 暗色 scrim + 玻璃面 + 米白文字 + 米白实底主按钮 + 暖陶强调；重写 frontmatter 全部颜色令牌与正文色值规范，补充对比度实测与影响面扫描 |
| v1.1 | 2026-12-15 | 定稿 6 处不一致并新增差分令牌；删除「待定」节，正文色值全部对齐 frontmatter |
