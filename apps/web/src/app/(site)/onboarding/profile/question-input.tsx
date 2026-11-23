"use client";

import { prefectureName, type AnswerValue, type Question, type RangeAnswer } from "@sakini/shared";
import {
  ChoiceFieldset,
  ChoiceOption,
  Field,
  Select,
  TextArea,
  TextInput,
} from "@/components/ui/field";

type Props = {
  question: Question;
  value: AnswerValue | undefined;
  error?: string;
  serviceArea: readonly string[];
  onChange: (value: AnswerValue) => void;
};

/** 設問の種類ごとの入力欄 */
export function QuestionInput({ question, value, error, serviceArea, onChange }: Props) {
  const id = `q-${question.id}`;

  switch (question.type) {
    case "text": {
      const text = typeof value === "string" ? value : "";
      const common = {
        id,
        name: question.id,
        value: text,
        maxLength: question.maxLength,
        placeholder: question.placeholder,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": error ? `${id}-error` : question.help ? `${id}-help` : undefined,
        onChange: (e: { target: { value: string } }) => onChange(e.target.value),
      };
      return (
        <Field
          id={id}
          label={question.label}
          help={question.help}
          error={error}
          required={question.required}
        >
          {question.multiline ? (
            <TextArea {...common} rows={5} />
          ) : (
            <TextInput {...common} type="text" />
          )}
          <p className="text-right text-xs text-muted">
            {text.length} / {question.maxLength}
            {question.minLength && question.minLength > 1
              ? `（${question.minLength}文字以上）`
              : ""}
          </p>
        </Field>
      );
    }

    case "single": {
      const selected = typeof value === "string" ? value : "";
      return (
        <ChoiceFieldset
          legend={question.label}
          help={question.help}
          error={error}
          required={question.required}
        >
          <div className="space-y-2">
            {question.options.map((option) => (
              <ChoiceOption
                key={option.value}
                type="radio"
                name={question.id}
                value={option.value}
                label={option.label}
                checked={selected === option.value}
                onChange={() => onChange(option.value)}
              />
            ))}
          </div>
        </ChoiceFieldset>
      );
    }

    case "multi": {
      const selected = Array.isArray(value) ? value : [];
      const max = question.maxSelected;
      return (
        <ChoiceFieldset
          legend={question.label}
          help={question.help}
          error={error}
          required={question.required}
        >
          <div className="grid grid-cols-2 gap-2">
            {question.options.map((option) => {
              const checked = selected.includes(option.value);
              return (
                <ChoiceOption
                  key={option.value}
                  type="checkbox"
                  name={question.id}
                  value={option.value}
                  label={option.label}
                  checked={checked}
                  disabled={!checked && max !== undefined && selected.length >= max}
                  onChange={(isChecked) =>
                    onChange(
                      isChecked
                        ? [...selected, option.value]
                        : selected.filter((v) => v !== option.value),
                    )
                  }
                />
              );
            })}
          </div>
        </ChoiceFieldset>
      );
    }

    case "range": {
      const range = (value as RangeAnswer | undefined) ?? undefined;
      const options = Array.from(
        { length: question.max - question.min + 1 },
        (_, i) => question.min + i,
      );
      const update = (key: "min" | "max", next: number) =>
        onChange({
          min: key === "min" ? next : (range?.min ?? question.min),
          max: key === "max" ? next : (range?.max ?? question.max),
        });
      return (
        <ChoiceFieldset
          legend={question.label}
          help={question.help}
          error={error}
          required={question.required}
        >
          <div className="flex items-center gap-2">
            <Select
              aria-label={`${question.label}（下限）`}
              value={range?.min ?? ""}
              onChange={(e) => update("min", Number(e.target.value))}
            >
              <option value="" disabled>
                下限
              </option>
              {options.map((n) => (
                <option key={n} value={n}>
                  {n}
                  {question.unit}
                </option>
              ))}
            </Select>
            <span aria-hidden>〜</span>
            <Select
              aria-label={`${question.label}（上限）`}
              value={range?.max ?? ""}
              onChange={(e) => update("max", Number(e.target.value))}
            >
              <option value="" disabled>
                上限
              </option>
              {options.map((n) => (
                <option key={n} value={n}>
                  {n}
                  {question.unit}
                </option>
              ))}
            </Select>
          </div>
        </ChoiceFieldset>
      );
    }

    case "boolean": {
      const selected = typeof value === "boolean" ? value : undefined;
      return (
        <ChoiceFieldset
          legend={question.label}
          help={question.help}
          error={error}
          required={question.required}
        >
          <div className="space-y-2">
            <ChoiceOption
              type="radio"
              name={question.id}
              value="true"
              label={question.trueLabel}
              checked={selected === true}
              onChange={() => onChange(true)}
            />
            <ChoiceOption
              type="radio"
              name={question.id}
              value="false"
              label={question.falseLabel}
              checked={selected === false}
              onChange={() => onChange(false)}
            />
          </div>
        </ChoiceFieldset>
      );
    }

    case "prefectures": {
      const selected = Array.isArray(value) ? value : [];
      return (
        <ChoiceFieldset
          legend={question.label}
          help={question.help}
          error={error}
          required={question.required}
        >
          <div className="grid grid-cols-2 gap-2">
            {serviceArea.map((code) => (
              <ChoiceOption
                key={code}
                type="checkbox"
                name={question.id}
                value={code}
                label={prefectureName(code) ?? code}
                checked={selected.includes(code)}
                onChange={(isChecked) =>
                  onChange(isChecked ? [...selected, code] : selected.filter((v) => v !== code))
                }
              />
            ))}
          </div>
        </ChoiceFieldset>
      );
    }
  }
}
