import {
  PREFECTURES,
  isPrefectureCode,
  serviceAreaLead,
  type PrefectureCode,
} from "@sakini/shared";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "@/theme";
import { OnboardingSteps } from "./onboarding-steps";
import { SelectField } from "./select-field";
import { Button, Field, Notice, Title } from "./ui";

const OPTIONS = PREFECTURES.map((p) => ({ value: p.code, label: p.name }));

/** お住まいの都道府県の画面の中身（Web の /onboarding/area と同じ文言） */
export function AreaView({
  initial,
  serviceArea,
  onSubmit,
}: {
  initial: string | null;
  serviceArea: readonly string[];
  /** 保存する。うまくいけば null（画面は呼ぶ側が移す）、だめなら理由の文言 */
  onSubmit: (prefecture: PrefectureCode) => Promise<string | null>;
}) {
  const [prefecture, setPrefecture] = useState(initial ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    if (!isPrefectureCode(prefecture)) return;
    setPending(true);
    setError(null);
    const problem = await onSubmit(prefecture);
    if (problem) {
      setError(problem);
      setPending(false);
    }
  }

  return (
    <View style={styles.stack}>
      <OnboardingSteps current="area" />
      {/* 全国のときは、日本国内にお住まいの方が対象だと書く（Web と同じ文言。設計判断 184） */}
      <Title title="お住まいの都道府県" lead={serviceAreaLead(serviceArea)} />
      <Field label="都道府県">
        <SelectField
          label="都道府県"
          value={prefecture || null}
          options={OPTIONS}
          onChange={setPrefecture}
        />
      </Field>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button onPress={() => void submit()} disabled={!prefecture} loading={pending}>
        次へ
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
});
