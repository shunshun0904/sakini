import { describe, expect, it } from "vitest";
import {
  SERVICE_PHASES,
  freePeriodLabel,
  isFreePhase,
  isServicePhase,
  phaseAnnouncementKind,
  phaseBadge,
  phaseChangeWarnings,
  shouldShowPhaseNotice,
  toServicePhase,
} from "../src/phase";

describe("サービスの段階", () => {
  it("事前登録 → β版 → 正式公開の順", () => {
    expect(SERVICE_PHASES).toEqual(["prelaunch", "beta", "live"]);
  });

  it("事前登録とβ版は全員無料、正式公開は料金あり", () => {
    expect(isFreePhase("prelaunch")).toBe(true);
    expect(isFreePhase("beta")).toBe(true);
    expect(isFreePhase("live")).toBe(false);
  });

  it("知らない値は、料金ありとして扱う（DB の service_phase() と同じ）", () => {
    expect(isServicePhase("beta")).toBe(true);
    expect(isServicePhase("closed")).toBe(false);
    expect(toServicePhase("closed")).toBe("live");
    expect(toServicePhase(null)).toBe("live");
    expect(toServicePhase("prelaunch")).toBe("prelaunch");
  });

  it("全員が無料の期間を伝える（正式公開の後は出さない）", () => {
    expect(freePeriodLabel("prelaunch")).toBe("事前登録とβ版の期間中は、すべての機能が無料です");
    expect(freePeriodLabel("beta")).toBe("β版の期間中は、すべての機能が無料です");
    expect(freePeriodLabel("live")).toBeNull();
  });

  it("β版の開始と正式公開のときだけ、利用者にお知らせする", () => {
    expect(phaseAnnouncementKind("prelaunch", "beta")).toBe("beta_started");
    expect(phaseAnnouncementKind("beta", "live")).toBe("launched");
    expect(phaseAnnouncementKind("prelaunch", "live")).toBe("launched");
    expect(phaseAnnouncementKind("beta", "beta")).toBeNull();
    expect(phaseAnnouncementKind("live", "beta")).toBeNull();
    expect(phaseAnnouncementKind("beta", "prelaunch")).toBeNull();
  });

  it("料金が始まるときと、戻すときは、運営者に注意を出す", () => {
    expect(phaseChangeWarnings("beta", "live")).toEqual([expect.stringMatching(/料金が始まり/)]);
    expect(phaseChangeWarnings("live", "beta")).toEqual([expect.stringMatching(/Stripe/)]);
    expect(phaseChangeWarnings("live", "prelaunch")).toHaveLength(2);
    expect(phaseChangeWarnings("prelaunch", "beta")).toEqual([]);
    expect(phaseChangeWarnings("beta", "beta")).toEqual([]);
  });

  it("事前登録とβ版は、右上の帯とお知らせで段階を伝える（正式公開の後は出さない。設計判断 140）", () => {
    expect(phaseBadge("prelaunch")).toMatchObject({
      ribbon: "事前登録",
      title: "いまは事前登録の期間です",
    });
    expect(phaseBadge("prelaunch")?.body).toContain(
      "事前登録とβ版の期間中は、すべての機能が無料です。",
    );
    // β版は首都圏から（設計判断 142）
    expect(phaseBadge("prelaunch")?.body).toContain(
      "β版は首都圏（東京・神奈川・埼玉・千葉）から始めます。ほかの地域は、登録した人が集まった地域から順に始めます。",
    );
    expect(phaseBadge("beta")).toMatchObject({ ribbon: "β版", title: "Sakini はβ版です" });
    expect(phaseBadge("beta")?.body).toContain("β版の期間中は、すべての機能が無料です。");
    expect(phaseBadge("live")).toBeNull();
  });

  it("お知らせは段階ごとに1回だけ出す（段階が変わったら、もう一度出す）", () => {
    expect(shouldShowPhaseNotice("prelaunch", null)).toBe(true);
    expect(shouldShowPhaseNotice("prelaunch", "prelaunch")).toBe(false);
    expect(shouldShowPhaseNotice("beta", "prelaunch")).toBe(true);
    expect(shouldShowPhaseNotice("beta", "beta")).toBe(false);
    expect(shouldShowPhaseNotice("live", null)).toBe(false);
  });
});
