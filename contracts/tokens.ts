// 本文件由 scripts/gen-tokens.py 从 docs/dev/06-design-system.md 生成，禁止手工修改。
// 重新生成：python3 scripts/gen-tokens.py

export const DESIGN_TOKENS = {
  "colors": {
    "surface": "#141d18",
    "surface-dim": "#0f1713",
    "surface-bright": "#1b271f",
    "surface-container-lowest": "rgba(9, 16, 12, 0.42)",
    "surface-container-low": "rgba(255, 255, 255, 0.07)",
    "surface-container": "rgba(255, 255, 255, 0.10)",
    "surface-container-high": "rgba(255, 255, 255, 0.14)",
    "surface-container-highest": "rgba(255, 255, 255, 0.18)",
    "on-surface": "#f5f1e3",
    "on-surface-variant": "rgba(240, 236, 220, 0.80)",
    "inverse-surface": "#f5f1e3",
    "inverse-on-surface": "#1e1c18",
    "outline": "rgba(242, 238, 224, 0.42)",
    "outline-variant": "rgba(242, 238, 224, 0.24)",
    "surface-tint": "#e8b79e",
    "primary": "#f1ecdc",
    "on-primary": "#1e1c18",
    "primary-container": "#fbf8ec",
    "on-primary-container": "#1e1c18",
    "inverse-primary": "#e8b79e",
    "secondary": "#e08a6a",
    "on-secondary": "#1e1c18",
    "secondary-container": "#c25c3f",
    "on-secondary-container": "#1e1c18",
    "tertiary": "#c25c3f",
    "on-tertiary": "#1e1c18",
    "tertiary-container": "#963c2a",
    "on-tertiary-container": "#f8d9cc",
    "error": "#e49278",
    "on-error": "#1e1c18",
    "error-container": "rgba(150, 60, 42, 0.38)",
    "on-error-container": "#f8d9cc",
    "primary-fixed": "rgba(62, 90, 54, 0.42)",
    "primary-fixed-dim": "rgba(62, 90, 54, 0.58)",
    "on-primary-fixed": "#d3e4c2",
    "on-primary-fixed-variant": "#bfd4af",
    "secondary-fixed": "rgba(126, 46, 30, 0.42)",
    "secondary-fixed-dim": "rgba(150, 60, 42, 0.55)",
    "on-secondary-fixed": "#f6cfc0",
    "on-secondary-fixed-variant": "#f8d9cc",
    "tertiary-fixed": "rgba(228, 146, 120, 0.18)",
    "tertiary-fixed-dim": "rgba(228, 146, 120, 0.30)",
    "on-tertiary-fixed": "#f3bba7",
    "on-tertiary-fixed-variant": "#f3bba7",
    "background": "#141d18",
    "on-background": "#f5f1e3",
    "surface-variant": "rgba(255, 255, 255, 0.07)",
    "diff-add-bg": "rgba(80, 112, 72, 0.40)",
    "diff-add-fg": "#dcebcf",
    "diff-del-bg": "rgba(150, 60, 42, 0.38)",
    "diff-del-fg": "#f8d9cc"
  },
  "fonts": {
    "serif": "\"Noto Serif\", \"Noto Serif CJK SC\", \"Source Han Serif SC\", \"Songti SC\", ui-serif, Georgia, serif",
    "sans": "Inter, ui-sans-serif, system-ui, sans-serif",
    "mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, monospace"
  },
  "typography": {
    "headline-lg": {
      "fontFamily": "Noto Serif",
      "fontSize": "36px",
      "fontWeight": "600",
      "lineHeight": "44px",
      "letterSpacing": "-0.02em"
    },
    "headline-lg-mobile": {
      "fontFamily": "Noto Serif",
      "fontSize": "28px",
      "fontWeight": "600",
      "lineHeight": "36px",
      "letterSpacing": "-0.015em"
    },
    "headline-md": {
      "fontFamily": "Noto Serif",
      "fontSize": "24px",
      "fontWeight": "600",
      "lineHeight": "32px",
      "letterSpacing": "-0.01em"
    },
    "headline-sm": {
      "fontFamily": "Noto Serif",
      "fontSize": "20px",
      "fontWeight": "500",
      "lineHeight": "28px"
    },
    "manuscript-body": {
      "fontFamily": "Noto Serif",
      "fontSize": "18px",
      "fontWeight": "400",
      "lineHeight": "30px"
    },
    "title-md": {
      "fontFamily": "Inter",
      "fontSize": "16px",
      "fontWeight": "600",
      "lineHeight": "24px"
    },
    "body-md": {
      "fontFamily": "Inter",
      "fontSize": "14px",
      "fontWeight": "400",
      "lineHeight": "20px"
    },
    "body-sm": {
      "fontFamily": "Inter",
      "fontSize": "13px",
      "fontWeight": "400",
      "lineHeight": "18px"
    },
    "label-md": {
      "fontFamily": "Inter",
      "fontSize": "12px",
      "fontWeight": "500",
      "lineHeight": "16px",
      "letterSpacing": "0.01em"
    },
    "code-sm": {
      "fontFamily": "JetBrains Mono",
      "fontSize": "12px",
      "fontWeight": "400",
      "lineHeight": "18px"
    }
  },
  "rounded": {
    "sm": "0.125rem",
    "DEFAULT": "0.25rem",
    "md": "0.375rem",
    "lg": "0.5rem",
    "xl": "0.75rem",
    "full": "9999px"
  },
  "spacing": {
    "gutter": "1.5rem",
    "margin": "2rem",
    "space-xs": "0.25rem",
    "space-sm": "0.5rem",
    "space-md": "1rem",
    "space-lg": "1.5rem",
    "space-xl": "2.5rem"
  }
} as const;

export type DesignTokens = typeof DESIGN_TOKENS;
