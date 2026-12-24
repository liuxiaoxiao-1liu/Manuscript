---
name: Slate Glass
colors:
  surface: '#0f1713'
  surface-dim: '#0b120e'
  surface-bright: '#16211e'
  surface-container-lowest: 'rgba(10, 18, 14, 0.44)'
  surface-container-low: 'rgba(255, 255, 255, 0.07)'
  surface-container: 'rgba(255, 255, 255, 0.10)'
  surface-container-high: 'rgba(255, 255, 255, 0.14)'
  surface-container-highest: 'rgba(255, 255, 255, 0.16)'
  on-surface: '#f5f1e3'
  on-surface-variant: 'rgba(242, 238, 223, 0.72)'
  on-surface-secondary: 'rgba(242, 238, 223, 0.88)'
  on-surface-subtle: 'rgba(242, 238, 223, 0.64)'
  inverse-surface: '#f5f1e3'
  inverse-on-surface: '#1e1c18'
  outline: 'rgba(242, 238, 223, 0.42)'
  outline-variant: 'rgba(242, 238, 223, 0.24)'
  line: 'rgba(242, 238, 223, 0.14)'
  surface-tint: '#e8b79e'
  accent: '#e8b79e'
  brand: '#a63b28'
  panel: 'rgba(11, 20, 16, 0.55)'
  topbar: 'rgba(10, 18, 14, 0.34)'
  modal: 'rgba(10, 18, 14, 0.52)'
  btn-shade: 'rgba(22, 33, 30, 0.06)'
  btn-shadow: 'rgba(4, 16, 10, 0.35)'
  btn-shadow-soft: 'rgba(4, 16, 10, 0.22)'
  overlay: 'rgba(4, 10, 8, 0.60)'
  canvas: '#e9efe7'
  ink-cold: '#16211e'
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
  success: '#5c8f63'
  warning: '#b9863f'
  danger: '#b45b45'
  info: '#5e8a8c'
  border: '#b9c6be'
  amber-text: '#f0d4a4'
  amber-line: '#ebc47e'
  violet-text: '#d8c7e6'
  violet-line: '#c9b3dc'
  moss-text: '#d3e4c2'
  moss-line: '#a8c494'
  background: '#0f1713'
  on-background: '#f5f1e3'
  surface-variant: 'rgba(255, 255, 255, 0.07)'
  diff-add-bg: 'rgba(80, 112, 72, 0.52)'
  diff-add-fg: '#dcebcf'
  diff-del-bg: 'rgba(150, 60, 42, 0.52)'
  diff-del-fg: '#f8d9cc'
typography:
  headline-lg:
    fontFamily: Inter
    fontSize: 36px
    fontWeight: '700'
    lineHeight: 44px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 36px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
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
  sm: 0.375rem
  DEFAULT: 0.625rem
  md: 0.75rem
  lg: 0.875rem
  xl: 1rem
  2xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1.5rem
  margin: 2rem
  sidebar: 14rem
  topbar: 3.75rem
  page: 1.75rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
  space-2xl: 4rem
---

# 06 视觉设计规范

顶部 frontmatter 是机器可读的设计令牌，实现时优先取用；正文描述的是设计意图与用法，出现冲突时以 frontmatter 为准。英文正文保留，便于与设计工具导出的 token 名一一对应；如需中文化，另行提出。

## Brand & Style

The theme is **Slate Glass · B2B v2.0**: an enterprise editorial workspace laid over the same full-bleed cedar-forest wallpaper. A cool slate scrim (`#08100C` at 52%) keeps the photograph visible while a dense, structured sidebar-and-topbar shell gives the product the feel of a serious B2B tool. Brand mark: a 32px clay-red rounded square (`brand` `#A63B28`, radius 8) with an ivory "M", followed by **Manuscript** and the secondary line **墨章工作台**.

Brand voice: "让每一次修改都有迹可循。" / "把审稿意见，留在正确的位置。" / "稿件不是一次写完的，是一个版本一个版本谈出来的。"

Three fixed pillars from the design system frame: 企业级信息密度、清爽冷灰画布、玻璃质感交互控件（高光 / 底影 / 同色底 / 柔圆角 / 细纹理）。玻璃质感只用于交互控件与面板，不用于正文阅读区。

## Colors

- **Wallpaper & Scrim:** Page background is `/wallpaper.webp` (desktop 16:9, centered `38%`, `cover`) under a slate scrim `rgba(8, 16, 12, 0.52)`; fallback `surface` `#0F1713`. Public/login artboards may add a brand panel `#08100C` at 46% and two warm clay glow blobs (`#E8B79E` at 10%).
- **Surfaces:** Cards use `surface-container-lowest` (`rgba(10, 18, 14, 0.44)`, 1px `outline` @ 28% and `backdrop-blur`); login/modals use `modal` (`rgba(10, 18, 14, 0.52)`) with 30% outline; sidebar uses `panel` (`rgba(11, 20, 16, 0.55)`); topbar uses `topbar` (`rgba(10, 18, 14, 0.34)`). Inset panels (quote boxes, sub-cards, table blocks) use white at 5–9% with a 1px ivory hairline (`outline-variant` / 20–30%).
- **Ink:** Primary text `#F5F1E3`; secondary `rgba(242,238,223,0.88)` (`on-surface-secondary`); muted `rgba(242,238,223,0.72)` (`on-surface-variant`); subtle `rgba(242,238,223,0.64)` (`on-surface-subtle`). Hairlines: `line` 14% (tables/dividers), `outline-variant` 24% (inputs/sub-panels), `outline` 42% (strong borders/secondary buttons).
- **Accent (`#E8B79E`, token `accent` / `surface-tint`):** Apricot link & emphasis text ("创建账号", active tab label, "查看合并请求 →", countdown, quote marks). Brand clay `#A63B28` (`brand`) is reserved for the logo square and notification/step badges.
- **Primary action (`#F1ECDC`):** Solid ivory glass pill: fill 97% ivory, 1px `#FFFFFF` 55% border, top highlight white 50%, bottom shade `#16211E` 6%, offset shadow `#04100A` 35%, label `on-primary` `#1E1C18` SemiBold.
- **Secondary glass action:** white 7% fill, 1px outline 42%, top highlight white 8%, bottom shade white 2%, shadow `#04100A` 22%, ivory label. Danger uses clay fill / clay outline (`secondary` / `tertiary`); success uses moss (`on-primary-fixed` / `primary-fixed`).
- **Semantic tokens (design frame):** Success `#5C8F63`, Warning `#B9863F`, Danger `#B45B45`, Info `#5E8A8C`, Border `#B9C6BE`; light-canvas reference tokens (`canvas` `#E9EFE7`, `ink-cold` `#16211E`) are documented by the design system for future light surfaces but the product artboards stay on wallpaper.
- **Chip colors:** Role/status chips use white 5% fill with 1px colored outline: neutral `outline` 30% / text `on-surface-secondary`; 主编 `on-surface` 38% / text `#F5F1E3`; amber `amber-line` 62% / text `amber-text`; violet `violet-line` 60% / text `violet-text`; green `moss-line` 60% / text `moss-text`; clay `secondary` 60% / text `on-secondary-fixed`.
- **Semantic Diffs:** Additions `diff-add-bg` / `diff-add-fg`, deletions `diff-del-bg` / `diff-del-fg`; diff blocks use only these four tokens.

## Typography

- **Workspace UI (`Inter`):** Every heading, label, table, button and modal title uses Inter. Page title `24 / Bold`; brand-block hero `36 / Bold`; card/block title `16 / SemiBold`; body `14 / Regular`; helper `13 / Regular`; field labels, nav items and buttons `12–13 / Medium–SemiBold`; numeric KPI `24 / Bold`.
- **Manuscript & public reading (`Noto Serif`):** Only manuscript body, public-page article text and diff content blocks use the serif stack at `manuscript-body` `18 / 30`. Heading of the public page keeps `Inter Bold`; article paragraphs fall back to `Noto Serif CJK SC` / `Source Han Serif SC` / `Songti SC`.
- **Monospace (`JetBrains Mono`):** Branch names, commit/MR identifiers, slugs, line numbers and timestamps.

## Layout & Spacing

- **8pt grid.** Spacing scale `4 · 8 · 12 · 16 · 24 · 32 · 48 · 64`.
- **Workspace shell:** sticky sidebar `224px` (`w-sidebar`), topbar `60px` (`h-topbar`), content padding `28px` (`px-page` / `py-page`), content max-width `1160px`.
- **Sidebar anatomy:** logo row → workspace switcher card → section label `工作台` → nav items (`我的项目` / `审稿工作台` / `通知中心` with badge / `收到的邀请`) → section label `当前项目` → project nav (`项目概览` / `合并请求` / `分支` / `成员与邀请` / `设置`) → bottom user card with sign-out menu.
- **Topbar anatomy:** breadcrumb left (`工作台 / 我的项目`), search field (`搜索项目、合并请求…`, `⌘K`) with two glass icon buttons, user name + avatar right.
- **Page anatomy:** title row (`24 Bold` + subtitle `13 muted` + right actions), optional KPI row (`3–4` stat cards), optional tab bar (glass strip, active tab ivory 16% + outline 30% + accent text), main two-column body (`1fr` + `~300px` rail) or full-width card stack.
- **Public & auth pages:** login/register use a 620px brand panel + centered glass card (472px wide, radius 24). Public page uses a slim top navigation (logo / 正文 · 本期目录 · 关于本刊 / 登录) and a 1fr + 350px rail. Invitation cards are centered (≈520px) on the wallpaper.
- **Responsive:** below 1024px the sidebar collapses into a top drawer trigger; below 768px the two-column bodies stack into a single column with 16px margins.

## Elevation & Depth

Glass recipe: **half-transparent same-tone fill + top highlight 20% + bottom shadow + 1px soft outline + 6% micro-texture + soft radius**. Only interactive controls and panels use glass; reading surfaces stay flat. Cards carry no heavy drop shadow — depth comes from translucent fills, ivory hairlines and a thin inner top highlight. Buttons add a small vertical shadow (`#04100A`) and translate down 1px on press.

## Shapes

- Controls / inputs: `6px` (`rounded-sm`) for tiny tokens, `10px` (`rounded`) for inputs & buttons.
- Cards: `14px` (`rounded-lg`); list-row cards `16px` (`rounded-xl`); tabs/workspace cards `12px` (`rounded-md`).
- Modals & login card: `16–24px` (`rounded-2xl`).
- Avoid fully pill-shaped primary buttons; pills (`rounded-full`) are only for avatars, toggles and count badges.

## Components

- **Glass button (primary):** height 44 (`h-11`), radius 10, ivory gradient (`#F1ECDC` 97%), 1px white 55% border, top highlight white 50%, bottom shade 6%, shadow, label `on-primary` SemiBold 13–14. Hover highlight +6%; active translate-y 1px & tighter shadow; focus ring `2px rgba(37,99,235,.35)` equivalent token (`focus-visible:outline-2 outline-primary`); disabled desaturate & lower opacity.
- **Glass button (secondary / danger / success / quiet):** 36–40px height, radius 10, white 7% fill + outline 42% border; danger uses clay-tinted glass; success uses moss-tinted glass; quiet is transparent text-only.
- **Card:** `rounded-lg` (14px) `bg-surface-container-lowest` + 1px `outline` 28% + `backdrop-blur`; padding 16–20. Title rows: 14–16 SemiBold ivory, optional right meta/chip; dividers `line`.
- **Stat card:** radius 14, padding 14–16; label 11 Medium muted; value 24 Bold ivory; sub 11 Regular subtle.
- **Tab bar:** full-width glass strip (`rounded-xl`, padding 6), each tab radius 10 padding 8×14 text 12 Medium; active tab ivory 16% fill + 30% border + accent text; counts inline.
- **Form controls:** label 12 Medium `on-surface-secondary`; input height 44, radius 10, fill white 9%, 1px outline 30%, text 14 ivory, placeholder `on-surface-subtle`; focus ring outline-primary. Textarea min-height 96 with char counter 11 subtle right-bottom.
- **Chips / badges:** radius 8, padding 3×8, 1px colored border at 60% + white 5% fill, 11 SemiBold text in tinted color; count badges are 18px clay circles (`brand`).
- **Tables:** header row 11 Medium subtle, rows separated by `line`, row padding 12; first column avatar circle 30 + name + email; action links 12 SemiBold (accent / clay).
- **Sidebar nav:** item height 34, radius 10, 13px; active = ivory 10% fill + 28% border + left 3px ivory accent bar + SemiBold text; idle = 88% ivory; section labels 10 Medium subtle uppercase spacing.
- **Topbar:** height 60, fill `topbar`, bottom hairline 20%; breadcrumb 13 Medium muted; search field height 36 radius 10 white 9% fill, outline 34%, shortcut badge 10 subtle.
- **Modal:** fixed overlay `rgba(4, 10, 8, 0.60)` + blur, centered card radius 16–20, fill `modal`, outline 30%, width 560–600, padding 24; footer right-aligned secondary + primary buttons.
- **Banners / notices:** full-width glass strip radius 10–12 with tinted fill & outline — amber (`secondary-fixed` + `amber-line`), moss (`primary-fixed` + `moss-line`), neutral info (white 5% + `outline-variant`).
- **Diff / code blocks:** inset dark panel white 5% fill with radius 12; line rows 13 mono/regular; additions `diff-add-bg`/`diff-add-fg` with "+" prefix; deletions `diff-del-bg`/`diff-del-fg` with "−" prefix.

## 令牌定稿

定稿依据：顶部 frontmatter 是唯一可生成的令牌源，正文只描述设计意图；正文与 frontmatter 冲突时一律以 frontmatter 为准。该收口方式与令牌单一来源、代码生成的治理要求一致，见 [07-engineering-standards.md](./07-engineering-standards.md) §11.1「单一来源」「代码生成」「命名」。

### v2.0 主题：Slate Glass · B2B v2.0（2026-12-24）

决策人：设计负责人。依据 Figma「Figma Basics」文件中的新设计系统画板 `00 · 设计系统 / Slate Glass · B2B` 与全部 24 个业务画板（1440×960）。v1.2 Ink on Wallpaper 的玻璃壁纸基调保留，布局、密度、按钮、控件与文字层级按 v2.0 重写。

| 层 | 令牌 | 取值 | 用途 |
|---|---|---|---|
| 画布 | `surface` / `background` | `#0F1713` | 壁纸回退底色与页面底色 |
| 玻璃卡片 | `surface-container-lowest` | `rgba(10, 18, 14, 0.44)` | 卡片、面板、表容器（配 `backdrop-blur`） |
| 侧栏 / 顶栏 / 弹窗 | `panel` / `topbar` / `modal` | 见 frontmatter | 壳层与浮层玻璃底 |
| 文字 | `on-surface` / `on-surface-secondary` / `on-surface-variant` / `on-surface-subtle` | `#F5F1E3` / 88% / 72% / 64% | 主 / 次 / 辅助 / 弱信息 |
| 强调 | `accent` / `brand` | `#E8B79E` / `#A63B28` | 链接与激活态 / 品牌徽标与角标 |
| 主按钮 | `primary` / `on-primary` / `primary-container` | `#F1ECDC` / `#1E1C18` / `#FBF8EC` | 玻璃主按钮与链接 |
| 语义 | `success` / `warning` / `danger` / `info` / `border` | `#5C8F63` / `#B9863F` / `#B45B45` / `#5E8A8C` / `#B9C6BE` | 状态与图表 |
| 角色 / 状态芯片 | `amber-*` / `violet-*` / `moss-*` | 见 frontmatter | 主编 / 编辑 / 审稿人等芯片 |
| 差分 | `diff-add-*` / `diff-del-*` | 见 frontmatter | 行内 diff 专用 |

对比度（WCAG 2.1，正常文本阈值 4.5:1，按卡片叠在壁纸 scrim 上的合成色计算）：`on-surface` 12.28:1；`on-surface-secondary` 9.61:1；`on-surface-variant` 6.97:1；`on-surface-subtle` 5.85:1；`accent` 7.73:1；`on-primary` / `primary` 14.40:1；`on-secondary` / `secondary` 6.49:1；`diff-add-fg` / `diff-add-bg` 6.97:1；`diff-del-fg` / `diff-del-bg` 7.71:1。

### 影响面扫描（v2.0）

- 设计令牌：新增 `on-surface-secondary`、`on-surface-subtle`、`accent`、`brand`、`panel`、`topbar`、`modal`、`line`、`success`、`warning`、`danger`、`info`、`border`、`canvas`、`ink-cold`、`amber-*`、`violet-*`、`moss-*` 颜色令牌，以及 `sidebar` / `topbar` / `page` 间距令牌、`2xl` 圆角；生成物 `contracts/tokens.css`、`contracts/tokens.ts` 由 `scripts/gen-tokens.py` 重新生成。
- 全局：`app/globals.css` 更新 scrim 为 `rgba(8, 16, 12, 0.52)`，新增玻璃按钮 / 卡片 / 输入 / 侧栏 / 顶栏 / 表格基础样式；标题字体从衬线改为 Inter，衬线只保留在正文与稿件阅读区。
- 壳层：全局顶部导航改为 `AppShell`（工作区：224px 侧栏 + 60px 顶栏；登录/注册/邀请/公开页：专用极简页头），见 [03-frontend.md](./03-frontend.md) §4.2。
- 组件：`Button`、`Card`、`PageHeader`、`StatusChip`、`Chip`、`TextField`、`ConfirmBar`、`ErrorNotice`、`AsyncState` 全部按 v2.0 配方重做；新增 `Modal`、`StatCard`、`TabBar`、`GlassIconButton` 共享件。

## 令牌与组件治理

三层令牌结构、单一来源与代码生成、硬编码扫描、组件 API 设计、语义化版本、可访问性与视觉回归，见 [07-engineering-standards.md](./07-engineering-standards.md) §11。

## 变更记录

| 版本 | 日期 | 内容 |
|---|---|---|
| v2.0 | 2026-12-24 | 主题升级为「Slate Glass · B2B v2.0」：按 Figma 新设计系统重写令牌（侧栏 224 / 顶栏 60 / 内容边距 28、玻璃按钮四层光影、角色芯片色、accent 与二级文字令牌）；标题字体改为 Inter Bold，衬线仅用于正文；新增壳层、表格、模态、Tab 等组件规范；补充对比度实测与影响面扫描 |
| v1.2 | 2026-12-24 | 主题整体切换为「文字嵌入壁纸 / Ink on Wallpaper」：壁纸满屏 + 暗色 scrim + 玻璃面 + 米白文字 + 米白实底主按钮 + 暖陶强调；重写 frontmatter 全部颜色令牌与正文色值规范，补充对比度实测与影响面扫描 |
| v1.1 | 2026-12-15 | 定稿 6 处不一致并新增差分令牌；删除「待定」节，正文色值全部对齐 frontmatter |
