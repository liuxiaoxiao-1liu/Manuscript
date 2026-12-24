import type { Metadata } from "next";
import Link from "next/link";

import { readResource } from "../../../../../features/http/read";
import { diffRounds, type RoundDiffEntry } from "../../../../../features/mr/round-diff";
import { Chip, EmptyBlock, PageShell } from "../../../../../features/ui/blocks";
import type { MergeRequestRoundsView } from "../../../../../shared/api/types";
import { formatUtcDateTime } from "../../../../../shared/format/date";
import { Button } from "../../../../../shared/ui/button";
import { Card } from "../../../../../shared/ui/card";
import { renderPageFailure } from "../../../../_lib/page-failure";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "轮次对比",
};

const KIND_LABELS: Record<RoundDiffEntry["kind"], string> = {
  added: "新增",
  removed: "删除",
  changed: "修改",
  unchanged: "未变化",
};

function DiffBlock({ entry }: { readonly entry: RoundDiffEntry }) {
  const changedOrRemoved = entry.kind === "removed" || entry.kind === "changed";
  const changedOrAdded = entry.kind === "added" || entry.kind === "changed";
  return (
    <li className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Chip
          tone={
            entry.kind === "removed" ? "secondary" : entry.kind === "added" ? "moss" : "neutral"
          }
        >
          {KIND_LABELS[entry.kind]}
        </Chip>
        <span className="font-mono text-code-sm text-on-surface-variant">{entry.paragraph_id}</span>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <div>
          {entry.before === null ? (
            <p className="rounded-lg border border-line px-3 py-2 text-body-sm text-on-surface-subtle">
              该段落为新增内容
            </p>
          ) : (
            <p
              className={
                changedOrRemoved
                  ? "rounded-lg border border-secondary/50 bg-diff-del-bg px-3 py-2 text-body-sm text-diff-del-fg"
                  : "rounded-lg border border-outline-variant px-3 py-2 text-body-sm text-on-surface"
              }
            >
              {changedOrRemoved ? "− " : ""}
              {entry.before}
            </p>
          )}
        </div>
        <div>
          {entry.after === null ? (
            <p className="rounded-lg border border-line px-3 py-2 text-body-sm text-on-surface-subtle">
              该段落已被删除
            </p>
          ) : (
            <p
              className={
                changedOrAdded
                  ? "rounded-lg border border-moss-line/50 bg-diff-add-bg px-3 py-2 text-body-sm text-diff-add-fg"
                  : "rounded-lg border border-outline-variant px-3 py-2 text-body-sm text-on-surface"
              }
            >
              {changedOrAdded ? "+ " : ""}
              {entry.after}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

function RoundsTimeline({
  rounds,
  latest,
}: {
  readonly rounds: MergeRequestRoundsView["rounds"];
  readonly latest: MergeRequestRoundsView["rounds"][number] | undefined;
}) {
  return (
    <Card title="轮次时间线">
      <ol className="space-y-2.5">
        {rounds.map((round) => (
          <li key={round.round_number} className="flex flex-wrap items-center gap-2">
            <span className="text-body-md font-medium text-on-surface">
              第 {round.round_number} 轮
            </span>
            <span className="font-mono text-code-sm text-on-surface-variant">
              {formatUtcDateTime(round.created_at)} UTC
            </span>
            {round === latest ? <Chip tone="primary">当前</Chip> : null}
            {round.voided ? <Chip tone="secondary">已作废</Chip> : null}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function RoundsComparison({
  previous,
  latest,
  diff,
}: {
  readonly previous: MergeRequestRoundsView["rounds"][number] | undefined;
  readonly latest: MergeRequestRoundsView["rounds"][number] | undefined;
  readonly diff: readonly RoundDiffEntry[];
}) {
  if (previous === undefined || latest === undefined) {
    return (
      <Card title={`第 ${latest?.round_number ?? 1} 轮快照`}>
        <p className="text-body-sm text-on-surface-variant">仅第 1 轮，暂无历史轮次可对比</p>
        <ul className="mt-3 space-y-2">
          {latest?.paragraphs.map((paragraph) => (
            <li
              key={paragraph.paragraph_id}
              className="glass-inset rounded-xl px-4 py-3 font-serif text-manuscript-body text-on-surface"
            >
              {paragraph.content}
            </li>
          ))}
        </ul>
      </Card>
    );
  }
  const added = diff.filter((entry) => entry.kind === "added").length;
  const removed = diff.filter((entry) => entry.kind === "removed").length;
  const changed = diff.filter((entry) => entry.kind === "changed").length;
  return (
    <Card title={`第 ${previous.round_number} 轮 → 第 ${latest.round_number} 轮`}>
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-outline-variant bg-white/[0.04] px-4 py-3">
        <span className="text-body-sm text-on-surface-secondary">
          第 {previous.round_number} 轮
        </span>
        <span aria-hidden="true" className="text-on-surface-subtle">
          →
        </span>
        <span className="text-body-sm font-semibold text-on-surface">
          第 {latest.round_number} 轮
        </span>
        <span className="ml-auto flex items-center gap-3 text-body-sm">
          <span className="text-diff-add-fg">+{added}</span>
          <span className="text-on-secondary-fixed">−{removed}</span>
          <span className="text-on-surface-variant">~{changed}</span>
        </span>
      </div>
      <ul className="space-y-4">
        {diff.map((entry) => (
          <DiffBlock key={entry.paragraph_id} entry={entry} />
        ))}
      </ul>
    </Card>
  );
}

export default async function RoundsPage({
  params,
}: {
  params: Promise<{ slug: string; mrId: string }>;
}) {
  const { slug, mrId } = await params;
  const basePath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}/rounds`;
  const mrPath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`;
  const result = await readResource<MergeRequestRoundsView>(
    `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/rounds`,
  );
  if (result.kind === "failure") {
    return renderPageFailure({ title: "轮次对比", path: basePath, error: result.error });
  }
  const rounds = result.data.rounds;
  const latest = rounds.at(-1);
  const previous = rounds.length >= 2 ? rounds[rounds.length - 2] : undefined;
  const diff =
    previous === undefined || latest === undefined
      ? []
      : diffRounds(previous.paragraphs, latest.paragraphs);
  return (
    <PageShell
      title="轮次对比"
      description="每次重新提交生成独立轮次，评论绑定对应轮次"
      actions={
        <Link href={mrPath}>
          <Button variant="secondary" size="sm">
            返回详情
          </Button>
        </Link>
      }
    >
      {rounds.length === 0 ? (
        <EmptyBlock message="暂无轮次记录" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="min-w-0 space-y-4">
            <RoundsComparison previous={previous} latest={latest} diff={diff} />
            <p className="text-[11px] leading-5 text-on-surface-subtle">
              注：未变化的段落也会列出，便于核对上下文；每一轮评论只归属提交时的轮次。
            </p>
          </div>
          <aside className="space-y-4">
            <RoundsTimeline rounds={rounds} latest={latest} />
          </aside>
        </div>
      )}
    </PageShell>
  );
}
