import { describe, expect, it } from "vitest";
import { appScreenFor } from "./app-screen";

describe("appScreenFor（読み込み中の枠の形）", () => {
  it.each([
    ["/home", "home"],
    ["/discover", "discover"],
    ["/proposals", "proposals"],
    ["/proposals/0b8f", "proposal"],
    ["/messages", "messages"],
    ["/messages/0b8f", "chat"],
    ["/mypage", "mypage"],
    ["/settings", "settings"],
    ["/settings/blocks", "other"],
    ["/membership/confirm", "other"],
    ["/feedback", "other"],
  ])("%s は %s", (path, screen) => {
    expect(appScreenFor(path)).toBe(screen);
  });
});
