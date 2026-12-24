import { readFileSync } from "node:fs";
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const enums = JSON.parse(readFileSync(new URL("./contracts/enums.json", import.meta.url), "utf8"));

const statusValues = enums.states.map((s) => s.value);
const errorValues = enums.error_codes.map((e) => e.code);
const enumPattern = [...statusValues, ...errorValues].join("|");

const enumLiteralBan = {
  selector: `Literal[value=/^(${enumPattern})$/]`,
  message: "枚举值禁止裸字面量，从 contracts/enums 引用常量或类型",
};

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      "contracts/**",
      ".next/**",
      "next-env.d.ts",
      "dist/**",
      "build/**",
      "coverage/**",
      ".screenshots/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // 07 §9：启用 type-aware 规则拦截未处理 Promise 与误用 async 函数。
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
    },
  },
  {
    files: ["app/**/*.{ts,tsx}"],
    plugins: {
      "@next/next": nextPlugin,
      "react-hooks": reactHooks,
    },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      ...reactHooks.configs.recommended.rules,
    },
  },
  {
    files: ["app/**/*.{ts,tsx}"],
    ignores: ["app/api/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["server/*", "@server/*", "db/*", "@db/*", "worker/*"],
              message: "前端禁止直接依赖后端或数据层，必须走 HTTP 接口（07 §3）",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["app/shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "server/*",
                "@server/*",
                "db/*",
                "@db/*",
                "worker/*",
                "**/features/**",
                "../features/*",
                "../../features/*",
                "../../../features/*",
              ],
              message: "shared 不得依赖后端、数据层或 features（07 §3、§9）",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["server/domain/**/*.ts", "server/repositories/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["next", "next/*", "react", "react-dom", "app/*"],
              message: "领域与数据层不得依赖框架或页面（07 §3）",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["server/services/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["next", "next/*", "react", "react-dom", "app/*", "worker/*"],
              message: "服务层不得依赖框架、页面或 worker 进程（07 §3）",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["app/**/*.{ts,tsx}", "server/**/*.ts", "worker/**/*.ts", "db/**/*.ts"],
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "AssignmentExpression[left.property.name='innerHTML']",
          message: "禁止 innerHTML，用文本节点或白名单清洗后的内容",
        },
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "禁止 dangerouslySetInnerHTML，富文本必须走白名单清洗",
        },
        {
          selector: "MemberExpression[object.name='process'][property.name='env']",
          message: "环境变量只能通过配置模块读取，业务代码禁止直连 process.env",
        },
        enumLiteralBan,
      ],
    },
  },
  {
    files: ["server/config/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "AssignmentExpression[left.property.name='innerHTML']",
          message: "禁止 innerHTML",
        },
        enumLiteralBan,
      ],
    },
  },
);
