import { splitIntoChunks } from "./chunks";

describe("splitIntoChunks", () => {
  it("決まった文字数以下に分け、つなぐと元に戻る", () => {
    const value = "a".repeat(1250);
    const chunks = splitIntoChunks(value, 600);
    expect(chunks.map((chunk) => chunk.length)).toEqual([600, 600, 50]);
    expect(chunks.join("")).toBe(value);
  });

  it("空の値も1つの塊にする", () => {
    expect(splitIntoChunks("", 600)).toEqual([""]);
  });

  it("絵文字（サロゲートペア）の途中では切らない", () => {
    const value = `${"a".repeat(5)}😊${"b".repeat(5)}`; // 😊 は5〜6文字目
    const chunks = splitIntoChunks(value, 6);
    expect(chunks).toEqual(["aaaaa", "😊bbbb", "b"]);
    expect(chunks.join("")).toBe(value);
    for (const chunk of chunks) {
      const last = chunk.charCodeAt(chunk.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
  });

  it("小さすぎる文字数は受け付けない", () => {
    expect(() => splitIntoChunks("abc", 1)).toThrow();
  });
});
