import { describe, expect, it } from "vitest";
import {
  isReservationActive,
  startOfMonthInJapan,
  summarizeReferrals,
  trialDaysFor,
} from "./referral-rules";

const NOW = new Date("2026-12-10T03:00:00Z"); // 日本時間 12月10日 12時

describe("申し込みの予約", () => {
  it("申し込みの画面を作ってから24時間は有効", () => {
    expect(isReservationActive("2026-12-09T04:00:00Z", NOW)).toBe(true);
    expect(isReservationActive("2026-12-09T02:59:00Z", NOW)).toBe(false);
    expect(isReservationActive(null, NOW)).toBe(false);
  });
});

describe("無料期間", () => {
  it("1か月無料1つにつき30日", () => {
    expect(trialDaysFor(0)).toBe(0);
    expect(trialDaysFor(1)).toBe(30);
    expect(trialDaysFor(2)).toBe(60);
  });

  it("Stripe の上限（730日）を超えない", () => {
    expect(trialDaysFor(100)).toBe(730);
  });
});

describe("日本時間の今月の初め", () => {
  it("12月1日 0時（日本時間）＝ 11月30日 15時（UTC）", () => {
    expect(startOfMonthInJapan(NOW).toISOString()).toBe("2026-11-30T15:00:00.000Z");
  });

  it("日本時間ではもう翌月の朝でも、正しく翌月の初めになる", () => {
    // UTC では11月30日 16時だが、日本時間では12月1日 1時
    expect(startOfMonthInJapan(new Date("2026-11-30T16:00:00Z")).toISOString()).toBe(
      "2026-11-30T15:00:00.000Z",
    );
  });
});

describe("紹介の状況", () => {
  it("成立・手続き中の人数、今月の特典の数、未使用の1か月無料、AIの会話が増える期限をまとめる", () => {
    const summary = summarizeReferrals({
      userId: "me",
      code: "ABCD2345",
      url: "https://sakini.example/invite/ABCD2345",
      referrals: [
        { inviter_id: "me", status: "qualified" },
        { inviter_id: "me", status: "qualified" },
        { inviter_id: "me", status: "pending" },
        { inviter_id: "someone", status: "qualified" }, // 自分が招待された紹介
      ],
      rewards: [
        {
          role: "inviter",
          kind: "free_month",
          status: "pending",
          ai_bonus_until: null,
          created_at: "2026-12-05T00:00:00Z",
        },
        {
          role: "inviter",
          kind: "free_month",
          status: "applied",
          ai_bonus_until: null,
          created_at: "2026-11-20T00:00:00Z",
        },
        {
          role: "invitee",
          kind: "ai_bonus",
          status: "applied",
          ai_bonus_until: "2026-12-30T00:00:00Z",
          created_at: "2026-12-01T00:00:00Z",
        },
        {
          role: "inviter",
          kind: "ai_bonus",
          status: "applied",
          ai_bonus_until: "2026-12-01T00:00:00Z",
          created_at: "2026-11-01T00:00:00Z",
        },
      ],
      now: NOW,
    });
    expect(summary.invited).toEqual({ qualified: 2, pending: 1 });
    expect(summary.rewardedThisMonth).toBe(1);
    expect(summary.monthlyLimit).toBe(5);
    expect(summary.freeMonths).toEqual({ pending: 1, applied: 1 });
    expect(summary.aiBonusUntil).toBe("2026-12-30T00:00:00Z");
  });

  it("期限が過ぎたAIの特典は出さない", () => {
    const summary = summarizeReferrals({
      userId: "me",
      code: "ABCD2345",
      url: "https://sakini.example/invite/ABCD2345",
      referrals: [],
      rewards: [
        {
          role: "inviter",
          kind: "ai_bonus",
          status: "applied",
          ai_bonus_until: "2026-12-01T00:00:00Z",
          created_at: "2026-11-01T00:00:00Z",
        },
      ],
      now: NOW,
    });
    expect(summary.aiBonusUntil).toBeNull();
  });
});
