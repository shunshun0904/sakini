import { describe, expect, it } from "vitest";
import { withFirstPhoto } from "./photo-text";

describe("withFirstPhoto", () => {
  const photos = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("選んだ写真を先頭にし、残りは元の順のまま並べる", () => {
    expect(withFirstPhoto(photos, "c").map((p) => p.id)).toEqual(["c", "a", "b"]);
    expect(photos.map((p) => p.id)).toEqual(["a", "b", "c"]);
  });
  it("ない写真なら、並びを変えない", () => {
    expect(withFirstPhoto(photos, "x")).toEqual(photos);
  });
});
