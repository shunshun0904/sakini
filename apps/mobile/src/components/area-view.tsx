import {
  PREFECTURES,
  formatServiceArea,
  isNationwide,
  isPrefectureCode,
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
      <Title
        title="お住まいの都道府県"
        lead={
          isNationwide(serviceArea)
            ? "全国どこにお住まいでもご利用いただけます。お住まいの都道府県は、お相手に表示し、お相手探しの条件にも使います。"
            : `現在の提供エリアは${formatServiceArea(serviceArea)}です。エリア外の方は待機リストでお待ちいただき、提供を始めたらメールでお知らせします。`
        }
      />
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
