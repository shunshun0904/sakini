import {
  BETA_LAUNCH_AREA,
  PREFECTURE_REGIONS,
  isInBetaLaunchArea,
  prefectureName,
} from "@sakini/shared";

/**
 * β版を始める目安（設計判断 142。138 の全国1,000人を改めた）：首都圏（1都3県）で年齢確認まで済んだ人が
 * 200人、うち女性が4割。目標は300人。ほかの地域は待機にして、人が集まった地域から広げる。
 * 地域ごとの人数とお相手の条件から、互いの条件に合うお相手の数を試算して決めた（首都圏200人で、
 * 全国1,000人より1人あたりのお相手が多い）
 */
export const BETA_READINESS = {
  area: BETA_LAUNCH_AREA,
  minimum: 200,
  target: 300,
  femaleSharePercent: 40,
} as const;

/** 数える段：登録した人・質問票まで答えた人・年齢確認まで済んだ人 */
export const READINESS_STAGES = ["registered", "questionnaire", "verified"] as const;
export type ReadinessStage = (typeof READINESS_STAGES)[number];

/** 性別（まだ答えていない人は unknown。合計にだけ入る） */
export type ReadinessGender = "female" | "male" | "other" | "unknown";

/** 数えるのに使うプロフィールの列 */
export type ReadinessProfile = {
  user_id: string;
  gender: string | null;
  prefecture: string | null;
  questionnaire_completed_at: string | null;
  age_verified_at: string | null;
};

export type GenderCounts = Record<ReadinessGender, number> & { total: number };
export type StageCounts = Record<ReadinessStage, GenderCounts>;

export type ReadinessArea = { code: string; name: string; counts: StageCounts };
export type ReadinessRegion = ReadinessArea & { prefectures: ReadinessArea[] };

export type ReadinessSummary = {
  /** 全国 */
  counts: StageCounts;
  /** β版を始める地域（首都圏の1都3県）。目安はここで数える */
  launchArea: StageCounts;
  /** 8地方区分ごと（中に都道府県ごと） */
  regions: ReadinessRegion[];
  /** 居住地をまだ選んでいない人 */
  noArea: StageCounts;
  /** 首都圏で年齢確認まで済んだ人のうち女性の割合（%。いなければ null） */
  femaleSharePercent: number | null;
  /** 首都圏で、目安の人数まであと何人（年齢確認まで） */
  remainingToMinimum: number;
  /** 首都圏で、今の人数のまま女性だけが増えたとして、女性が4割になるまであと何人 */
  femaleNeeded: number;
  /** 目安（首都圏で200人・女性4割）に届いたか */
  ready: boolean;
};

function emptyGender(): GenderCounts {
  return { female: 0, male: 0, other: 0, unknown: 0, total: 0 };
}

function emptyStages(): StageCounts {
  return { registered: emptyGender(), questionnaire: emptyGender(), verified: emptyGender() };
}

function genderOf(value: string | null): ReadinessGender {
  return value === "female" || value === "male" || value === "other" ? value : "unknown";
}

function add(counts: StageCounts, profile: ReadinessProfile): void {
  const gender = genderOf(profile.gender);
  const stages: ReadinessStage[] = ["registered"];
  if (profile.questionnaire_completed_at) stages.push("questionnaire");
  if (profile.age_verified_at) stages.push("verified");
  for (const stage of stages) {
    counts[stage][gender] += 1;
    counts[stage].total += 1;
  }
}

/**
 * 女性の割合が目安に届くまで、女性があと何人いればよいか（男性などは増えないとして）。
 * (女性 + w) ÷ (合計 + w) ≥ p% を整数で解く（小数の誤差を出さない）
 */
export function femaleNeededFor(total: number, female: number, percent: number): number {
  const need = Math.ceil((percent * total - 100 * female) / (100 - percent));
  return Math.max(0, need);
}

/**
 * プロフィールを、段・性別・地域ごとに数える。審査用・挙動テスト用のアカウント（excluded）は数えない。
 * β版の目安は、首都圏（1都3県）の人数で見る
 */
export function summarizeReadiness(
  profiles: Iterable<ReadinessProfile>,
  excluded: ReadonlySet<string>,
): ReadinessSummary {
  const counts = emptyStages();
  const launchArea = emptyStages();
  const noArea = emptyStages();
  const byPrefecture = new Map<string, StageCounts>();
  for (const profile of profiles) {
    if (excluded.has(profile.user_id)) continue;
    add(counts, profile);
    if (isInBetaLaunchArea(profile.prefecture)) add(launchArea, profile);
    const code = profile.prefecture;
    if (!code) {
      add(noArea, profile);
      continue;
    }
    let area = byPrefecture.get(code);
    if (!area) {
      area = emptyStages();
      byPrefecture.set(code, area);
    }
    add(area, profile);
  }

  const regions = PREFECTURE_REGIONS.map((region) => {
    const regionCounts = emptyStages();
    const prefectures: ReadinessArea[] = [];
    for (const code of region.codes) {
      const area = byPrefecture.get(code);
      if (!area) continue;
      prefectures.push({ code, name: prefectureName(code) ?? code, counts: area });
      for (const stage of READINESS_STAGES) {
        for (const key of Object.keys(area[stage]) as (keyof GenderCounts)[]) {
          regionCounts[stage][key] += area[stage][key];
        }
      }
    }
    return { code: region.id, name: region.name, counts: regionCounts, prefectures };
  });

  const { total, female } = launchArea.verified;
  const percent = BETA_READINESS.femaleSharePercent;
  return {
    counts,
    launchArea,
    regions,
    noArea,
    femaleSharePercent: total > 0 ? Math.round((female / total) * 1000) / 10 : null,
    remainingToMinimum: Math.max(0, BETA_READINESS.minimum - total),
    femaleNeeded: femaleNeededFor(total, female, percent),
    ready: total >= BETA_READINESS.minimum && 100 * female >= percent * total,
  };
}
