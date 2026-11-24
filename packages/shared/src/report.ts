import type { Database } from "./database.types";

/**
 * 通報の種類（設計判断 75。Web と Expo で共通）。
 * 値は supabase/migrations/20261124140000_report_categories.sql の enum と合わせる。
 */
export type ReportCategory = Database["public"]["Enums"]["report_category"];

/** 通報の種類（label は利用者の画面、short は運営の画面） */
export const REPORT_CATEGORIES: readonly { value: ReportCategory; label: string; short: string }[] =
  [
    { value: "minor", label: "18歳未満かもしれない", short: "18歳未満の疑い" },
    {
      value: "scam",
      label: "詐欺・勧誘（お金や投資の話、ほかのサービスへの誘導）",
      short: "詐欺・勧誘",
    },
    { value: "married", label: "既婚者かもしれない", short: "既婚者の疑い" },
    {
      value: "impersonation",
      label: "なりすまし（写真やプロフィールが本人でない）",
      short: "なりすまし",
    },
    { value: "harassment", label: "暴言・嫌がらせ・性的な言動", short: "暴言・嫌がらせ" },
    { value: "other", label: "その他", short: "その他" },
  ];

export const REPORT_CATEGORY_VALUES = REPORT_CATEGORIES.map((c) => c.value) as [
  ReportCategory,
  ...ReportCategory[],
];

/** 運営の画面の短い名前 */
export function reportCategoryShortLabel(category: ReportCategory): string {
  return REPORT_CATEGORIES.find((c) => c.value === category)?.short ?? "その他";
}

/**
 * 急いで確かめる種類（18歳未満の疑い）。運営にすぐメールで知らせ、運営が対応するまで
 * 通報された人を日次バッチの対象から外す（DB の list_matching_candidates）。管理画面では先に出す
 */
export function isUrgentReport(category: ReportCategory): boolean {
  return category === "minor";
}

/** 理由の記述が必要な種類（「その他」は種類だけでは中身がわからない） */
export function reportNeedsReason(category: ReportCategory): boolean {
  return category === "other";
}
