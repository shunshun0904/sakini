import type { AnswerValue, Question, RangeAnswer } from "@sakini/shared";
import { View } from "react-native";
import { makeStyles, space } from "@/theme";
import { PrefecturePicker } from "./prefecture-picker";
import { SelectField } from "./select-field";
import { Checkbox, Field, RadioRow, TextField } from "./ui";
import { Text } from "./text";

type Props = {
  question: Question;
  value: AnswerValue | undefined;
  error?: string | undefined;
  serviceArea: readonly string[];
  /** 住んでいる都道府県（お相手の居住地を「となりまで」などでまとめて選ぶときの起点） */
  homePrefecture: string | null;
  onChange: (value: AnswerValue) => void;
};

/** 設問の種類ごとの入力欄（Web の onboarding/profile/question-input.tsx と同じ） */
export function QuestionInput({
  question,
  value,
  error,
  serviceArea,
  homePrefecture,
  onChange,
}: Props) {
  const styles = useStyles();
  const help = question.help ? { help: question.help } : {};
  switch (question.type) {
    case "text": {
      const text = typeof value === "string" ? value : "";
      return (
        <View style={styles.stack}>
          <TextField
            label={question.label}
            {...help}
            error={error ?? null}
            value={text}
            onChangeText={onChange}
            maxLength={question.maxLength}
            multiline={question.multiline ?? false}
            {...(question.placeholder ? { placeholder: question.placeholder } : {})}
          />
          <Text style={styles.counter}>
            {text.length} / {question.maxLength}
            {question.minLength && question.minLength > 1
              ? `（${question.minLength}文字以上）`
              : ""}
          </Text>
        </View>
      );
    }

    case "single": {
      const selected = typeof value === "string" ? value : "";
      return (
        <Field label={question.label} {...help} error={error ?? null}>
          <View style={styles.choices} accessibilityRole="radiogroup">
            {question.options.map((option) => (
              <RadioRow
                key={option.value}
                label={option.label}
                selected={selected === option.value}
                onPress={() => onChange(option.value)}
              />
            ))}
          </View>
        </Field>
      );
    }

    case "multi": {
      const selected = Array.isArray(value) ? value : [];
      const max = question.maxSelected;
      return (
        <Field label={question.label} {...help} error={error ?? null}>
          <View style={styles.grid}>
            {question.options.map((option) => {
              const checked = selected.includes(option.value);
              return (
                <View key={option.value} style={styles.cell}>
                  <Checkbox
                    tone="brand"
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
                </View>
              );
            })}
          </View>
        </Field>
      );
    }

    case "range": {
      const range = value as RangeAnswer | undefined;
      const options = Array.from({ length: question.max - question.min + 1 }, (_, i) => {
        const n = question.min + i;
        return { value: String(n), label: `${n}${question.unit}` };
      });
      const update = (key: "min" | "max") => (next: string) =>
        onChange({
          min: key === "min" ? Number(next) : (range?.min ?? question.min),
          max: key === "max" ? Number(next) : (range?.max ?? question.max),
        });
      return (
        <Field label={question.label} {...help} error={error ?? null}>
          <View style={styles.range}>
            <View style={styles.rangePart}>
              <SelectField
                label={`${question.label}（下限）`}
                placeholder="下限"
                value={range ? String(range.min) : null}
                options={options}
                onChange={update("min")}
              />
            </View>
            <Text style={styles.tilde}>〜</Text>
            <View style={styles.rangePart}>
              <SelectField
                label={`${question.label}（上限）`}
                placeholder="上限"
                value={range ? String(range.max) : null}
                options={options}
                onChange={update("max")}
              />
            </View>
          </View>
        </Field>
      );
    }

    case "boolean": {
      const selected = typeof value === "boolean" ? value : undefined;
      return (
        <Field label={question.label} {...help} error={error ?? null}>
          <View style={styles.choices} accessibilityRole="radiogroup">
            <RadioRow
              label={question.trueLabel}
              selected={selected === true}
              onPress={() => onChange(true)}
            />
            <RadioRow
              label={question.falseLabel}
              selected={selected === false}
              onPress={() => onChange(false)}
            />
          </View>
        </Field>
      );
    }

    case "prefectures":
      return (
        <PrefecturePicker
          label={question.label}
          {...help}
          error={error ?? null}
          selected={Array.isArray(value) ? value : []}
          serviceArea={serviceArea}
          homePrefecture={homePrefecture}
          onChange={onChange}
        />
      );
  }
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.xs },
  counter: { color: colors.muted, fontSize: 12, textAlign: "right" },
  choices: { gap: space.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: space.md },
  cell: { width: "50%", paddingRight: space.sm },
  range: { flexDirection: "row", alignItems: "center", gap: space.sm },
  rangePart: { flex: 1 },
  tilde: { color: colors.muted },
}));
