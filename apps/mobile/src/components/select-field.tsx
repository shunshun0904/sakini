import { useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { columnStyle, font, makeStyles, radius, space } from "@/theme";
import { Text } from "./text";

export type SelectOption = { value: string; label: string };

const ROW_HEIGHT = 52;

/**
 * 一覧から1つ選ぶ欄（都道府県・生年月日など）。押すと下から一覧が開き、選ぶと閉じる。
 * React Native には Web の <select> がないため、Modal と一覧で作る。
 * label は読み上げと一覧の見出しに使う（画面に出す名前は Field で付ける）
 */
export function SelectField({
  label,
  value,
  options,
  placeholder = "選んでください",
  onChange,
}: {
  label: string;
  value: string | null;
  options: readonly SelectOption[];
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = options[selectedIndex];

  function choose(next: string) {
    onChange(next);
    setOpen(false);
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}：${selected?.label ?? "未選択"}`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.field, pressed && styles.pressed]}
      >
        <Text style={selected ? styles.value : styles.placeholder} numberOfLines={1}>
          {selected?.label ?? placeholder}
        </Text>
        <Text style={styles.chevron}>▾</Text>
      </Pressable>
      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <SafeAreaView edges={["bottom"]} style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} accessibilityRole="header">
                {label}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="閉じる"
                hitSlop={space.md}
                onPress={() => setOpen(false)}
              >
                <Text style={styles.close}>閉じる</Text>
              </Pressable>
            </View>
            <FlatList
              data={options}
              keyExtractor={(o) => o.value}
              // 選択肢は多くても100ほどなので、すべて描いておく（選んでいるところから見せる）
              initialNumToRender={options.length}
              initialScrollIndex={Math.max(0, selectedIndex - 2)}
              getItemLayout={(_, index) => ({
                length: ROW_HEIGHT,
                offset: ROW_HEIGHT * index,
                index,
              })}
              renderItem={({ item }) => {
                const on = item.value === value;
                return (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel={item.label}
                    accessibilityState={{ checked: on }}
                    onPress={() => choose(item.value)}
                    style={({ pressed }) => [
                      styles.option,
                      on && styles.optionOn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.optionLabel, on && styles.optionLabelOn]}>
                      {item.label}
                    </Text>
                    {on ? <Text style={styles.check}>✓</Text> : null}
                  </Pressable>
                );
              }}
            />
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  field: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space.lg,
  },
  pressed: { opacity: 0.6 },
  value: { flex: 1, color: colors.ink, fontSize: 17 },
  placeholder: { flex: 1, color: colors.muted, fontSize: 17 },
  chevron: { color: colors.muted, fontSize: 14 },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" },
  // 大きい画面では、スマホの幅で中央に出す（設計判断 187）
  sheet: {
    ...columnStyle,
    maxHeight: "70%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.xl,
    paddingVertical: space.lg,
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  close: { color: colors.brandStrong, fontSize: font.body, fontWeight: "700" },
  option: {
    height: ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.xl,
  },
  optionOn: { backgroundColor: colors.brandSoft },
  optionLabel: { color: colors.ink, fontSize: 17 },
  optionLabelOn: { color: colors.brandStrong, fontWeight: "700" },
  check: { color: colors.brandText, fontSize: 17, fontWeight: "800" },
}));
