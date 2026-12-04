"use client";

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
import { ChoiceFieldset, ChoiceOption } from "@/components/ui/field";

/**
 * お相手の居住地を選ぶ。住んでいる都道府県から「となり」「同じ地方」「全国」へワンタップで広げられ、
 * 一覧は地方ごとにまとめる（住んでいる地方と、選んでいる都道府県がある地方は開いておく）。
 */
export function PrefecturePicker({
  name,
  legend,
  help,
  error,
  required,
  selected,
  serviceArea,
  homePrefecture,
  onChange,
}: {
  name: string;
  legend: string;
  help?: string;
  error?: string;
  required?: boolean;
  selected: readonly string[];
  serviceArea: readonly string[];
  homePrefecture: string | null | undefined;
  onChange: (codes: string[]) => void;
}) {
  const inArea = new Set(serviceArea);
  const home = homePrefecture && inArea.has(homePrefecture) ? homePrefecture : null;
  const homeName = home ? prefectureName(home) : undefined;
  const homeRegion = regionOf(home);
  const active = matchingPartnerAreaPreset(selected, home, serviceArea);
  const chosen = new Set(selected);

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

  return (
    <ChoiceFieldset legend={legend} help={help} error={error} required={required}>
      <div role="group" aria-label="まとめて選ぶ" className="flex flex-wrap gap-2">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            aria-pressed={active === preset.id}
            onClick={() => onChange(partnerAreaFor(preset.id, home, serviceArea))}
            className={`h-10 rounded-full border px-4 text-sm font-bold transition-colors ${
              active === preset.id
                ? "border-brand bg-brand text-white"
                : "border-line bg-surface text-ink hover:border-brand"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <p className="text-sm" aria-live="polite">
        {selected.length > 0 ? (
          <>
            <span className="font-bold">{selected.length}都道府県</span>
            を選んでいます（{describePrefectures(selected)}）
          </>
        ) : (
          "まだ選んでいません"
        )}
      </p>
      <p className="text-xs text-muted">
        となりには、橋やトンネルでつながる県（関門・瀬戸内の橋・アクアライン・青函トンネル）も含みます。
      </p>

      <div className="space-y-2">
        {PREFECTURE_REGIONS.map((region) => {
          const codes = region.codes.filter((c) => inArea.has(c));
          if (codes.length === 0) return null;
          const count = codes.filter((c) => chosen.has(c)).length;
          const allSelected = count === codes.length;
          return (
            <details
              key={region.id}
              open={region.id === homeRegion?.id || count > 0}
              className="group rounded-xl border border-line bg-surface"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-bold [&::-webkit-details-marker]:hidden">
                <span>
                  {region.name}
                  <span className="ml-2 text-xs font-normal text-muted">
                    {count}/{codes.length}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="text-muted transition-transform group-open:rotate-180"
                >
                  ▾
                </span>
              </summary>
              <div className="space-y-2 px-3 pb-3">
                <button
                  type="button"
                  onClick={() => setRegion(codes, !allSelected)}
                  className="text-sm font-bold text-brand-strong underline"
                >
                  {allSelected ? `${region.name}をすべて外す` : `${region.name}をすべて選ぶ`}
                </button>
                {/* 2列でも「鹿児島県」などが語の途中で改行しないよう、小さめの選択肢にする（設計判断 186） */}
                <div className="grid grid-cols-2 gap-2">
                  {codes.map((code) => (
                    <ChoiceOption
                      key={code}
                      compact
                      type="checkbox"
                      name={name}
                      value={code}
                      label={prefectureName(code) ?? code}
                      checked={chosen.has(code)}
                      onChange={(isChecked) => toggle(code, isChecked)}
                    />
                  ))}
                </div>
              </div>
            </details>
          );
        })}
      </div>
    </ChoiceFieldset>
  );
}
