import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type DocName = "01-common.md" | "02-backend.md" | "05-qa.md";

const docPath = (name: DocName): string =>
  fileURLToPath(new URL(`../../../docs/dev/${name}`, import.meta.url));

export const readDoc = (name: DocName): string => readFileSync(docPath(name), "utf8");

export const sliceSection = (text: string, heading: string, nextHeading?: string): string => {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`文档缺少章节标题：${heading}`);
  }
  const rest = text.slice(start + heading.length);
  if (nextHeading === undefined) {
    return rest;
  }
  const end = rest.indexOf(nextHeading);
  if (end < 0) {
    throw new Error(`章节「${heading}」之后找不到终止标题：${nextHeading}`);
  }
  return rest.slice(0, end);
};

const CODE_SPAN = /`([^`]+)`/g;

export const backticked = (text: string): string[] => {
  const spans: string[] = [];
  for (const match of text.matchAll(CODE_SPAN)) {
    const value = match[1];
    if (value !== undefined) {
      spans.push(value);
    }
  }
  return spans;
};

const isSeparatorRow = (cells: string[]): boolean => cells.every((cell) => /^:?-+:?$/.test(cell));

const splitRow = (line: string): string[] => {
  const trimmed = line.trim();
  const withoutLead = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutTail = withoutLead.endsWith("|") ? withoutLead.slice(0, -1) : withoutLead;
  return withoutTail.split("|").map((cell) => cell.trim());
};

// 只返回数据行：表头（下一行是分隔线的行）与分隔行都丢掉，避免调用方各自过滤。
export const parseTableRows = (block: string): string[][] => {
  const lines = block.split("\n");
  const rows: string[][] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || !line.trim().startsWith("|")) {
      continue;
    }
    const next = lines[index + 1];
    const nextIsSeparator = next !== undefined && isSeparatorRow(splitRow(next));
    if (nextIsSeparator) {
      continue;
    }
    const cells = splitRow(line);
    if (cells.length > 0 && !isSeparatorRow(cells)) {
      rows.push(cells);
    }
  }
  return rows;
};

export const firstToken = (cell: string | undefined): string =>
  (cell ?? "").trim().split(/\s+/)[0] ?? "";
