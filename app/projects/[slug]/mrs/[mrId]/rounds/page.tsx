import type { Metadata } from "next";
import Link from "next/link";

import { readResource } from "../../../../../features/http/read";
import { diffRounds, type RoundDiffEntry } from "../../../../../features/mr/round-diff";
import { Chip, EmptyBlock, PageShell } from "../../../../../features/ui/blocks";
import type { MergeRequestRoundsView } from "../../../../../shared/api/types";
import { formatUtcDateTime } from "../../../../../shared/format/date";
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
  return (
    <li className="space-y-xs">
      <div className="flex flex-wrap items-center gap-sm">
        <Chip tone={entry.kind === "removed" ? "secondary" : "neutral"}>
          {KIND_LABELS[entry.kind]}
        </Chip>
        <span className="font-mono text-code-sm text-on-surface-variant">{entry.paragraph_id}</span>
      </div>
      {entry.before === null ? null : (
        <p
          className={
            entry.kind === "removed" || entry.kind === "changed"
              ? "rounded border border-outline-variant bg-diff-del-bg p-sm text-body-sm text-diff-del-fg"
              : "rounded border border-outline-variant p-sm text-body-sm text-on-surface"
          }
        >
          {entry.kind === "changed" || entry.kind === "removed" ? "− " : ""}
          {entry.before}
        </p>
      )}
      {entry.after === null ? null : (
        <p
          className={
            entry.kind === "added" || entry.kind === "changed"
              ? "rounded border border-outline-variant bg-diff-add-bg p-sm text-body-sm text-diff-add-fg"
              : "rounded border border-outline-variant p-sm text-body-sm text-on-surface"
          }
        >
          {entry.kind === "added" || entry.kind === "changed" ? "+ " : ""}
          {entry.after}
        </p>
      )}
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
      <ol className="space-y-sm">
        {rounds.map((round) => (
          <li key={round.round_number} className="flex flex-wrap items-center gap-sm">
            <span className="text-body-md text-on-surface">第 {round.round_number} 轮</span>
            <span className="text-body-sm text-on-surface-variant">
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
        <ul className="mt-sm space-y-xs">
          {latest?.paragraphs.map((paragraph) => (
            <li key={paragraph.paragraph_id} className="text-body-md text-on-surface">
              {paragraph.content}
            </li>
          ))}
        </ul>
      </Card>
    );
  }
  return (
    <Card title={`第 ${previous.round_number} 轮 → 第 ${latest.round_number} 轮`}>
      <ul className="space-y-md">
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
    <PageShell title="轮次对比" description="每次重新提交生成独立轮次，评论绑定对应轮次">
      <p>
        <Link
          href={mrPath}
          className="text-body-md text-primary underline-offset-4 hover:underline"
        >
          返回详情
        </Link>
      </p>
      {rounds.length === 0 ? (
        <EmptyBlock message="暂无轮次记录" />
      ) : (
        <>
          <RoundsTimeline rounds={rounds} latest={latest} />
          <RoundsComparison previous={previous} latest={latest} diff={diff} />
        </>
      )}
    </PageShell>
  );
}
