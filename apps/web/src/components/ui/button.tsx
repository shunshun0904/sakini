import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Phrases } from "@/components/phrases";

type Variant = "primary" | "secondary" | "ghost" | "danger";

// 押すと少し沈み、主のボタンはティールから水色へのグラデーションに光のにじみと、なぞると光が横切る（設計判断 116）
const base =
  "relative inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-6 text-center text-base font-bold tracking-[0.1em] transition-[transform,filter,box-shadow,border-color,color,background-color] duration-200 ease-out active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100";

const variants: Record<Variant, string> = {
  primary:
    "sheen bg-[linear-gradient(110deg,var(--color-brand),var(--color-brand-2))] text-white shadow-[0_10px_30px_-12px_color-mix(in_srgb,var(--color-glow-1)_75%,transparent)] hover:brightness-110 hover:shadow-[0_12px_36px_-10px_color-mix(in_srgb,var(--color-glow-1)_85%,transparent)]",
  secondary: "glass text-ink hover:border-brand hover:text-brand-strong",
  ghost: "text-brand-strong hover:bg-brand-soft",
  danger: "bg-danger text-on-danger hover:opacity-90",
};

export function buttonClass(variant: Variant = "primary", className = ""): string {
  return `${base} ${variants[variant]} ${className}`.trim();
}

type ButtonProps = ComponentProps<"button"> & { variant?: Variant; loading?: boolean };

export function Button({
  variant = "primary",
  loading = false,
  className = "",
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, className)}
    >
      {loading ? <Spinner /> : null}
      <Label>{children}</Label>
    </button>
  );
}

type ButtonLinkProps = {
  href: string;
  variant?: Variant;
  className?: string;
  /** 押すと何が起きるかを説明する文の id（aria-describedby） */
  describedBy?: string;
  children: ReactNode;
};

export function ButtonLink({
  href,
  variant = "primary",
  className = "",
  describedBy,
  children,
}: ButtonLinkProps) {
  return (
    <Link href={href} className={buttonClass(variant, className)} aria-describedby={describedBy}>
      <Label>{children}</Label>
    </Link>
  );
}

/** 文字だけのボタンは、区切りの良い所で改行する（設計判断 186） */
function Label({ children }: { children: ReactNode }) {
  return typeof children === "string" ? <Phrases text={children} /> : children;
}

export function Spinner() {
  return (
    <span
      aria-hidden
      className="inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
    />
  );
}
