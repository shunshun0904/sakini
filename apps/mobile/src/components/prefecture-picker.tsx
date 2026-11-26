import {
  PREFECTURE_REGIONS,
  describePrefectures,
  isNationwide,
  matchingPartnerAreaPreset,
  partnerAreaFor,
  prefectureName,
  regionOf,
  type PartnerAreaPreset,
} from "@sakini/shared";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { font, makeStyles, radius, space } from "@/theme";
import { Checkbox, Chip, Field } from "./ui";
import { Text } from "./text";

/**
 * お相手の居住地を選ぶ（Web の onboarding/profile/prefecture-picker.tsx と同じ）。
 * 住んでいる都道府県から「となり」「同じ地方」「全国」へワンタップで広げられ、一覧は地方ごとにまとめる
 * （住んでいる地方と、選んでいる都道府県がある地方は開いておく）。
 */
export function PrefecturePicker({
  label,
  help,
  error,
  selected,
  serviceArea,
  homePrefecture,
  onChange,
}: {
  label: string;
  help?: string;
  error?: string | null;
  selected: readonly string[];
  serviceArea: readonly string[];
  homePrefecture: string | null | undefined;
  onChange: (codes: string[]) => void;
}) {
  const styles = useStyles();
  const inArea = new Set(serviceArea);
  const home = homePrefecture && inArea.has(homePrefecture) ? homePrefecture : null;
  const homeName = home ? prefectureName(home) : undefined;
  const homeRegion = regionOf(home);
  const active = matchingPartnerAreaPreset(selected, home, serviceArea);
  const chosen = new Set(selected);
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        PREFECTURE_REGIONS.filter(
          (r) => r.id === homeRegion?.id || r.codes.some((c) => chosen.has(c)),
        ).map((r) => r.id),
      ),
  );

  const presets: { id: PartnerAreaPreset; label: string }[] = [
    ...(home && homeName
      ? [
          { id: "home" as const, label: `${homeName}だけ` },
          { id: "nearby" as const, label: "となりまで" },
          { id: "region" as const, label: `${homeRegion?.name ?? "同じ地方"}まで` },
        ]
      : []),
    { id: "all", label: isNationwide(serviceArea) ? "全国" : "提供エリアすべて" },
  ];

  function toggle(code: string, isChecked: boolean) {
    const next = new Set(selected);
    if (isChecked) next.add(code);
    else next.delete(code);
    onChange([...next].sort());
  }

  function setRegion(codes: readonly string[], select: boolean) {
    const next = new Set(selected);
    for (const code of codes) {
      if (select) next.add(code);
      else next.delete(code);
    }
    onChange([...next].sort());
  }

  function toggleOpen(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <Field label={label} {...(help ? { help } : {})} error={error ?? null}>
      <View style={styles.presets} accessibilityLabel="まとめて選ぶ">
        {presets.map((preset) => (
          <Chip
            key={preset.id}
            label={preset.label}
            selected={active === preset.id}
            onPress={() => onChange(partnerAreaFor(preset.id, home, serviceArea))}
          />
        ))}
      </View>
      <Text style={styles.summary} accessibilityLiveRegion="polite">
        {selected.length > 0
          ? `${selected.length}都道府県を選んでいます（${describePrefectures(selected)}）`
          : "まだ選んでいません"}
      </Text>
      <Text style={styles.note}>
        となりには、橋やトンネルでつながる県（関門・瀬戸内の橋・アクアライン・青函トンネル）も含みます。
      </Text>
      <View style={styles.regions}>
        {PREFECTURE_REGIONS.map((region) => {
          const codes = region.codes.filter((c) => inArea.has(c));
          if (codes.length === 0) return null;
          const count = codes.filter((c) => chosen.has(c)).length;
          const allSelected = count === codes.length;
          const expanded = open.has(region.id);
          return (
            <View key={region.id} style={styles.region}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${region.name}（${count}/${codes.length}）`}
                accessibilityState={{ expanded }}
                onPress={() => toggleOpen(region.id)}
                style={styles.regionHeader}
              >
                <Text style={styles.regionName}>
                  {region.name}
                  <Text style={styles.regionCount}>
                    {"  "}
                    {count}/{codes.length}
                  </Text>
                </Text>
                <Text style={styles.chevron}>{expanded ? "▴" : "▾"}</Text>
              </Pressable>
              {expanded ? (
                <View style={styles.regionBody}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setRegion(codes, !allSelected)}
                    hitSlop={space.sm}
                  >
                    <Text style={styles.regionAll}>
                      {allSelected ? `${region.name}をすべて外す` : `${region.name}をすべて選ぶ`}
                    </Text>
                  </Pressable>
                  <View style={styles.grid}>
                    {codes.map((code) => (
                      <View key={code} style={styles.cell}>
                        <Checkbox
                          tone="brand"
                          label={prefectureName(code) ?? code}
                          checked={chosen.has(code)}
                          onChange={(isChecked) => toggle(code, isChecked)}
                        />
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </Field>
  );
}

const useStyles = makeStyles((colors) => ({
  presets: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  summary: { color: colors.ink, fontSize: font.small, fontWeight: "700" },
  note: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  regions: { gap: space.sm },
  region: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  regionHeader: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
  },
  regionName: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  regionCount: { color: colors.muted, fontSize: 12, fontWeight: "400" },
  chevron: { color: colors.muted, fontSize: 14 },
  regionBody: { gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.lg },
  regionAll: {
    color: colors.brandStrong,
    fontSize: font.small,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: space.md },
  cell: { width: "50%", paddingRight: space.sm },
}));
