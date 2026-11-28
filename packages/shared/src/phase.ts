import { BETA_LAUNCH_AREA_TEXT } from "./beta-area";

/**
 * サービスの段階（Web・Expo・ワーカーで共通）。運営が管理画面で切り替える。
 *   prelaunch：事前登録。登録・あなたのAIの作成・サンプル会話・シェア・友だちの招待はできるが、AIマッチングはまだ
 *   beta     ：β版。AIマッチングを始め、全員がメッセージを含むすべての機能を無料で使える
 *   live     ：正式公開。料金あり（女性は無料、女性以外は本マッチング後のメッセージに有料会員が必要）
 */
export const SERVICE_PHASES = ["prelaunch", "beta", "live"] as const;
export type ServicePhase = (typeof SERVICE_PHASES)[number];

export const SERVICE_PHASE_LABELS: Record<ServicePhase, { title: string; description: string }> = {
  prelaunch: {
    title: "事前登録",
    description:
      "登録、あなたのAIの作成、サンプル会話、シェア、友だちの招待ができます。AIマッチングはβ版から始まります。",
  },
  beta: {
    title: "β版（全員無料）",
    description:
      "AIマッチングが始まります。本マッチング後のメッセージを含め、すべての機能を全員が無料で使えます。",
  },
  live: {
    title: "正式公開",
    description:
      "料金が始まります。女性は無料、男性・その他の方は本マッチング後のメッセージに有料会員が必要です。",
  },
};

export function isServicePhase(value: unknown): value is ServicePhase {
  return typeof value === "string" && (SERVICE_PHASES as readonly string[]).includes(value);
}

/** 事前登録とβ版の間は、全員がすべての機能を無料で使える */
export function isFreePhase(phase: ServicePhase): boolean {
  return phase !== "live";
}

/** 全員が無料の期間を伝える一文（正式公開の後は null） */
export function freePeriodLabel(phase: ServicePhase): string | null {
  if (phase === "prelaunch") return "事前登録とβ版の期間中は、すべての機能が無料です";
  if (phase === "beta") return "β版の期間中は、すべての機能が無料です";
  return null;
}

/**
 * 段階を切り替えたときに、登録している利用者へ送るお知らせ。
 *   beta_started：事前登録からβ版へ（AIマッチングが始まる）
 *   launched    ：正式公開へ（料金が始まる。事前登録から直接なら、AIマッチングも始まる）
 * それ以外の切り替え（戻すとき）は、お知らせしない。
 */
export type PhaseAnnouncementKind = "beta_started" | "launched";

export function phaseAnnouncementKind(
  previous: ServicePhase,
  next: ServicePhase,
): PhaseAnnouncementKind | null {
  if (previous === next) return null;
  if (next === "live") return "launched";
  if (previous === "prelaunch" && next === "beta") return "beta_started";
  return null;
}

/** 段階を切り替える前に、運営者に確かめてもらう注意（管理画面に出す） */
export function phaseChangeWarnings(previous: ServicePhase, next: ServicePhase): string[] {
  if (previous === next) return [];
  const warnings: string[] = [];
  if (next === "live") {
    warnings.push(
      "正式公開にすると料金が始まり、男性・その他で有料会員でない方は、本マッチング後のメッセージを読む・送ることができなくなります。切り替える日は、前もって利用者に知らせてください。",
    );
  }
  if (previous === "live") {
    warnings.push(
      "正式公開から戻すと、全員が無料になり、有料会員の申し込みも止まります。有料会員の請求は自動では止まらないため、必要なら Stripe で止めてください。",
    );
  }
  if (next === "prelaunch") {
    warnings.push("事前登録に戻すと、その夜からAIマッチングが止まります。");
  }
  return warnings;
}

/**
 * 事前登録・β版であることを伝える印（設計判断 140）。Web とアプリで同じ文言にする。
 *   ribbon：画面の右上の角に斜めにかける帯の文字
 *   title・body：最初に1回だけ出すお知らせ（端末ごと。段階が変わったら、もう一度1回）
 * 正式公開の後は出さない（null）
 */
export type PhaseBadge = {
  ribbon: string;
  title: string;
  body: readonly string[];
};

export function phaseBadge(phase: ServicePhase): PhaseBadge | null {
  const free = freePeriodLabel(phase);
  if (phase === "prelaunch") {
    return {
      ribbon: "事前登録",
      title: "いまは事前登録の期間です",
      body: [
        "β版の公開から、あなたのAIがお相手と話し始めます。",
        // β版は首都圏から（設計判断 142）
        `${BETA_LAUNCH_AREA_TEXT.start}${BETA_LAUNCH_AREA_TEXT.others}`,
        `${free}。`,
      ],
    };
  }
  if (phase === "beta") {
    return {
      ribbon: "β版",
      title: "Sakini はβ版です",
      body: [
        "画面や機能が変わることがあります。",
        `${free}。`,
        "気づいたことは、ホームの「ご意見を送る」から教えてください。",
      ],
    };
  }
  return null;
}

/** お知らせを見たことを端末に覚える鍵（値は見たときの段階。アプリの SecureStore でも使える文字だけ） */
export const PHASE_NOTICE_STORAGE_KEY = "sakini.phase-notice";

/** お知らせを出すか：印のある段階で、その段階のお知らせをまだ見ていなければ出す */
export function shouldShowPhaseNotice(phase: ServicePhase, seen: string | null): boolean {
  return phaseBadge(phase) !== null && seen !== phase;
}

/** 段階の値をそろえる（読めない・知らない値は、料金ありとして扱う。DB の service_phase() と同じ） */
export function toServicePhase(value: unknown): ServicePhase {
  return isServicePhase(value) ? value : "live";
}
