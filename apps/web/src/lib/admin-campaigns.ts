/**
 * 運営の画面「広告・キャンペーン」（設計判断 129）：広告などのリンクから来て登録した人を、来た元・媒体・キャンペーン・
 * 登録した場所（Web・アプリ）ごとに、登録・利用開始・有料会員の数で出す（数えるのは DB の admin_signup_attributions）。
 * クリック数と費用は、広告会社の管理画面で見る
 */

/** 集計する期間（日。all は全部） */
export const CAMPAIGN_PERIODS = ["30", "90", "all"] as const;
export type CampaignPeriod = (typeof CAMPAIGN_PERIODS)[number];

export const CAMPAIGN_PERIOD_LABELS: Record<CampaignPeriod, string> = {
  "30": "直近30日",
  "90": "直近90日",
  all: "すべて",
};

/** 画面の ?period= を読む（形が違えば直近90日） */
export function parseCampaignPeriod(value: string | string[] | undefined): CampaignPeriod {
  const v = Array.isArray(value) ? value[0] : value;
  return (CAMPAIGN_PERIODS as readonly string[]).includes(v ?? "") ? (v as CampaignPeriod) : "90";
}

/** 期間のはじめ（ISO の文字列。すべてなら null） */
export function campaignSince(period: CampaignPeriod, now: Date = new Date()): string | null {
  if (period === "all") return null;
  return new Date(now.getTime() - Number(period) * 86_400_000).toISOString();
}

/** DB の admin_signup_attributions の1行 */
export type CampaignRow = {
  platform: string;
  source: string;
  medium: string | null;
  campaign: string | null;
  registered: number;
  activated: number;
  paid: number;
};

export type CampaignTableRow = {
  key: string;
  source: string;
  medium: string;
  campaign: string;
  platform: string;
  registered: number;
  activated: string;
  paid: string;
};

const PLATFORM_LABELS: Record<string, string> = { web: "Web", app: "アプリ" };

/** 数と、登録に対する割合（例：「3（60%）」）。登録が0なら数だけ */
export function withRate(count: number, registered: number): string {
  if (registered <= 0) return String(count);
  return `${count}（${Math.round((count / registered) * 100)}%）`;
}

/** 表の行にする（並びは DB の順＝登録の多い順のまま。ないものは「—」） */
export function campaignTableRows(rows: readonly CampaignRow[]): CampaignTableRow[] {
  return rows.map((row) => ({
    key: [row.platform, row.source, row.medium ?? "", row.campaign ?? ""].join("|"),
    source: row.source,
    medium: row.medium ?? "—",
    campaign: row.campaign ?? "—",
    platform: PLATFORM_LABELS[row.platform] ?? row.platform,
    registered: row.registered,
    activated: withRate(row.activated, row.registered),
    paid: withRate(row.paid, row.registered),
  }));
}
