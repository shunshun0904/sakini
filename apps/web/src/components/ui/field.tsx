import type { ComponentProps, ReactNode } from "react";
import { Phrases } from "@/components/phrases";

export const inputClass =
  "w-full rounded-xl border border-line bg-surface px-4 py-3 text-base text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none aria-[invalid=true]:border-danger";

export function Field({
  id,
  label,
  help,
  error,
  required,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block font-bold">
        {label}
        {required ? <span className="ml-2 text-xs font-normal text-brand-strong">必須</span> : null}
      </label>
      {help ? (
        <p id={`${id}-help`} className="text-sm text-muted">
          {help}
        </p>
      ) : null}
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function TextInput(props: ComponentProps<"input">) {
  return <input {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

export function TextArea(props: ComponentProps<"textarea">) {
  return <textarea {...props} className={`${inputClass} min-h-32 ${props.className ?? ""}`} />;
}

export function Select(props: ComponentProps<"select">) {
  return <select {...props} className={`${inputClass} appearance-none ${props.className ?? ""}`} />;
}

/** fieldset で囲む選択式の設問（ラジオ・チェックボックス用） */
export function ChoiceFieldset({
  legend,
  help,
  error,
  required,
  children,
}: {
  legend: string;
  help?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <fieldset className="space-y-2" aria-invalid={error ? true : undefined}>
      <legend className="font-bold">
        {legend}
        {required ? <span className="ml-2 text-xs font-normal text-brand-strong">必須</span> : null}
      </legend>
      {help ? <p className="text-sm text-muted">{help}</p> : null}
      {children}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </fieldset>
  );
}

/** ラジオボタンとチェックボックスを、押しやすいカード型の選択肢として出す */
export function ChoiceOption({
  type,
  name,
  value,
  checked,
  onChange,
  label,
  disabled,
  compact = false,
}: {
  type: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  /**
   * 2列に並べるときの小さめの選択肢（文字と余白を詰め、スマホの幅でも
   * 「ファッション」などが語の途中で改行しないようにする。設計判断 186）
   */
  compact?: boolean;
}) {
  return (
    <label
      className={`flex min-h-12 cursor-pointer items-center rounded-xl border py-2 transition-colors ${
        compact ? "gap-2 px-3 text-sm" : "gap-3 px-4"
      } ${checked ? "border-brand bg-brand-soft" : "border-line bg-surface"} ${
        disabled ? "cursor-not-allowed opacity-50" : ""
      }`}
    >
      <input
        type={type}
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-5 shrink-0 accent-[var(--color-brand)]"
      />
      <Phrases text={label} />
    </label>
  );
}
