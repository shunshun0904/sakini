import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { PHOTO_LONG_SIDE, preparePhoto } = await import("./photo-metadata");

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

describe("お相手に見せる写真を整える", () => {
  it.each(["jpeg", "webp"] as const)("%s：メタデータを消し、JPEG にそろえる", async (format) => {
    const original = await photoWithLocation(format);
    expect((await sharp(original).metadata()).exif).toBeDefined();

    const prepared = await preparePhoto(original);
    const meta = await sharp(prepared).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
  });

  it("向きの情報は画素に反映してから消す（横倒しにならない）", async () => {
    const prepared = await preparePhoto(await photoWithLocation("jpeg"));
    const meta = await sharp(prepared).metadata();
    expect(meta.orientation).toBeUndefined();
    expect([meta.width, meta.height]).toEqual([20, 40]);
  });

  it("大きな写真は長い辺を縮めて軽くし、小さな写真は広げない", async () => {
    // 縮める効き目が分かるよう、べた塗りではなく細かい模様の写真にする
    const width = 3000;
    const height = 4000;
    const pixels = Buffer.alloc(width * height * 3);
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = (i * 31 + ((i / 97) | 0) * 17) % 256;
    const original = await sharp(pixels, { raw: { width, height, channels: 3 } })
      .jpeg({ quality: 90 })
      .toBuffer();
    const prepared = await preparePhoto(original);
    const meta = await sharp(prepared).metadata();
    expect([meta.width, meta.height]).toEqual([1080, PHOTO_LONG_SIDE]);
    expect(prepared.length).toBeLessThan(original.length / 4);

    const small = await sharp({
      create: { width: 200, height: 100, channels: 3, background: "#5070e0" },
    })
      .jpeg()
      .toBuffer();
    const smallMeta = await sharp(await preparePhoto(small)).metadata();
    expect([smallMeta.width, smallMeta.height]).toEqual([200, 100]);
  });

  it("透けた PNG は、黒ではなく白の地にする", async () => {
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const { data } = await sharp(await preparePhoto(png))
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(250);
  });
});
