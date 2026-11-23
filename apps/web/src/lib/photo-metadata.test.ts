import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { stripPhotoMetadata } = await import("./photo-metadata");

/** 位置情報（GPS）と向き（横倒し）を持つ写真を作る */
async function photoWithLocation(format: "jpeg" | "webp"): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 20, channels: 3, background: "#e07050" } })
    [format]()
    .withExif({
      IFD0: { Copyright: "テスト" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "35/1 41/1 0/1" },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

describe("写真の位置情報を消す", () => {
  it.each(["jpeg", "webp"] as const)("%s：メタデータを消し、形式はそのまま", async (format) => {
    const original = await photoWithLocation(format);
    expect((await sharp(original).metadata()).exif).toBeDefined();

    const stripped = await stripPhotoMetadata(original);
    const meta = await sharp(stripped).metadata();
    expect(meta.format).toBe(format);
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
  });

  it("向きの情報は画素に反映してから消す（横倒しにならない）", async () => {
    const stripped = await stripPhotoMetadata(await photoWithLocation("jpeg"));
    const meta = await sharp(stripped).metadata();
    expect(meta.orientation).toBeUndefined();
    expect([meta.width, meta.height]).toEqual([20, 40]);
  });
});
