"use client";

import type { MyProject } from "../shared/api/types";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Chip, RoleChip } from "../features/ui/blocks";
import { cx } from "../shared/ui/cx";

type FilterKey = "all" | "managed" | "joined";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "managed", label: "我管理的" },
  { key: "joined", label: "我参与的" },
];

function matchesFilter(project: MyProject, filter: FilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "managed") return project.roles.includes("OWNER");
  return project.roles.some((role) => role !== "OWNER");
}

function ProjectRow({ project }: { readonly project: MyProject }) {
  const href = `/projects/${encodeURIComponent(project.slug)}`;
  return (
    <li>
      <div className="glass-card flex items-center gap-4 rounded-2xl px-5 py-4 transition-colors hover:border-outline-variant">
        <Link
          href={href}
          aria-hidden="true"
          tabIndex={-1}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-outline-variant bg-white/[0.08] font-sans text-title-md font-semibold text-on-surface"
        >
          {project.name.slice(0, 1)}
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={href}
              className="truncate font-sans text-title-md font-semibold text-on-surface hover:text-accent"
            >
              {project.name}
            </Link>
            {project.roles.map((role) => (
              <RoleChip key={role} role={role} />
            ))}
            {/* 归档项目在「我的项目」里显示为只读条目（01-common §5.1）。 */}
            {project.archived ? <Chip>已归档·只读</Chip> : null}
          </div>
          <p className="mt-1 truncate text-body-sm text-on-surface-subtle">
            <span className="font-mono text-code-sm">{project.slug}</span>
            <span className="mx-2">·</span>
            {project.archived ? "项目已归档，仅可查看" : "点击进入项目概览"}
          </p>
        </div>
        <Link
          href={href}
          className="flex shrink-0 items-center gap-1.5 rounded-[10px] px-3 py-2 text-body-sm font-medium text-on-surface-secondary hover:bg-white/[0.07] hover:text-on-surface"
        >
          进入项目
          <span aria-hidden="true">→</span>
        </Link>
      </div>
    </li>
  );
}

export function ProjectsList({
  projects,
  initialQuery,
}: {
  readonly projects: MyProject[];
  readonly initialQuery: string;
}) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [query, setQuery] = useState(initialQuery);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return projects.filter((project) => {
      if (!matchesFilter(project, filter)) return false;
      if (needle.length === 0) return true;
      return (
        project.name.toLowerCase().includes(needle) || project.slug.toLowerCase().includes(needle)
      );
    });
  }, [projects, filter, query]);

  return (
    <section className="space-y-4" aria-label="项目列表">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="筛选项目"
          className="flex items-center gap-1 rounded-xl border border-outline-variant bg-surface-container-lowest p-1.5 backdrop-blur-md"
        >
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={cx(
                "rounded-[10px] border px-3.5 py-1.5 text-body-sm transition-colors",
                filter === item.key
                  ? "border-outline bg-surface-container-high font-semibold text-accent"
                  : "border-transparent text-on-surface-secondary hover:bg-white/[0.07] hover:text-on-surface",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-[280px]" id="projects-search">
          <label htmlFor="my-projects-search" className="sr-only">
            搜索项目
          </label>
          <input
            id="my-projects-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索项目名称或 slug"
            className="glass-input h-10 w-full pl-9"
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-subtle"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          >
            <path d="M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM10.8 10.8 14 14" />
          </svg>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="glass-card rounded-2xl px-4">
          <p className="py-10 text-center text-body-sm text-on-surface-variant">
            {projects.length === 0 ? "你还没有参与任何项目" : "没有符合筛选条件的项目"}
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {visible.map((project) => (
            <ProjectRow key={project.project_id} project={project} />
          ))}
        </ul>
      )}
    </section>
  );
}
