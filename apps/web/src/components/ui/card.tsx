import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`glass rounded-[var(--radius-card)] p-5 ${className}`}>{children}</section>
  );
}

/** 画面の見出し。画面の切り替えの動き（page-enter）で一緒に出るので、ここでは動かさない（設計判断 239） */
export function PageTitle({ title, lead }: { title: string; lead?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-bold leading-snug">{title}</h1>
      {lead ? <p className="mt-2 text-muted">{lead}</p> : null}
    </header>
  );
}
