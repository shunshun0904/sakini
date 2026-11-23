import { describe, expect, it } from "vitest";
import { profileCompleteness } from "../src/profile-completeness";

const intro = (n: number) => "あ".repeat(n);

describe("プロフィールの充実度", () => {
  it("何もないときは0%で、次は写真を勧める", () => {
    const c = profileCompleteness({ approvedPhotos: 0, pendingPhotos: 0, answers: {} });
    expect(c.total).toBe(6);
    expect(c.done).toBe(0);
    expect(c.percent).toBe(0);
    expect(c.next?.id).toBe("photo_first");
    expect(c.items.find((i) => i.id === "photo_three")?.remaining).toBe("あと3枚");
  });

  it("すべて済むと100%で、次に勧める項目はない", () => {
    const c = profileCompleteness({
      approvedPhotos: 3,
      pendingPhotos: 0,
      answers: {
        self_intro: intro(100),
        interests: ["travel", "cafe", "movies"],
        values_note: "家族との時間を大切にしています",
        favorite_topics: ["travel"],
      },
    });
    expect(c.done).toBe(6);
    expect(c.percent).toBe(100);
    expect(c.next).toBeNull();
  });

  it("写真は運営の確認を通ったものだけを数え、確認待ちは「確認中」にする", () => {
    const c = profileCompleteness({ approvedPhotos: 1, pendingPhotos: 2, answers: {} });
    const first = c.items.find((i) => i.id === "photo_first");
    const three = c.items.find((i) => i.id === "photo_three");
    expect(first?.done).toBe(true);
    expect(three?.done).toBe(false);
    expect(three?.reviewing).toBe(true);
    expect(three?.remaining).toBeNull();
    // 確認待ちの項目は飛ばして、次の項目を勧める
    expect(c.next?.id).toBe("self_intro");
  });

  it("自己紹介と趣味は、目安まであといくつかを出す", () => {
    const c = profileCompleteness({
      approvedPhotos: 0,
      pendingPhotos: 0,
      answers: { self_intro: `  ${intro(40)}  `, interests: ["travel"] },
    });
    expect(c.items.find((i) => i.id === "self_intro")?.remaining).toBe("あと60文字");
    expect(c.items.find((i) => i.id === "interests")?.remaining).toBe("あと2つ");
  });

  it("空の任意の回答は、済みにしない", () => {
    const c = profileCompleteness({
      approvedPhotos: 0,
      pendingPhotos: 0,
      answers: { values_note: "   ", favorite_topics: [] },
    });
    expect(c.items.find((i) => i.id === "values_note")?.done).toBe(false);
    expect(c.items.find((i) => i.id === "favorite_topics")?.done).toBe(false);
  });

  it("割合は6項目中いくつ済んだか", () => {
    const c = profileCompleteness({
      approvedPhotos: 1,
      pendingPhotos: 0,
      answers: { interests: ["a", "b", "c"] },
    });
    expect(c.done).toBe(2);
    expect(c.percent).toBe(33);
  });
});
