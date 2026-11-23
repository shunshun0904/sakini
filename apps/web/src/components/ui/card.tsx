import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`rounded-[var(--radius-card)] border border-line bg-surface p-5 ${className}`}
    >
      {children}
    </section>
  );
}

export function PageTitle({ title, lead }: { title: string; lead?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-bold leading-snug">{title}</h1>
      {lead ? <p className="mt-2 text-muted">{lead}</p> : null}
    </header>
  );
}
