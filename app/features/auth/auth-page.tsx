"use client";

import type { ReactNode } from "react";
import { Card } from "../../shared/ui/card";
import { PageShell } from "../ui/blocks";

export function AuthPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <PageShell title={title} description={description}>
      <Card className="max-w-2xl">{children}</Card>
    </PageShell>
  );
}
