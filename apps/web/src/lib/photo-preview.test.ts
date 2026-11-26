import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { PREVIEW_LONG_SIDE, makePhotoPreview } = await import("./photo-preview");

/** 縦長で、位置情報（GPS）と向き（横倒し）を持つ、模様のある写真 */
async function portraitWithLocation(): Promise<Buffer> {
  const width = 300;
  const height = 400;
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = (i * 37) % 256;
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "35/1 41/1 0/1" } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

function decode(dataUrl: string): Buffer {
  return Buffer.from(dataUrl.replace(/^data:image\/jpeg;base64,/, ""), "base64");
}

describe("さがすの、ぼかした写真（設計判断 122）", () => {
  it("長い辺が数十ピクセルの JPEG の data URL にする（元の写真は送らない）", async () => {
    const preview = await makePhotoPreview(await portraitWithLocation());
    expect(preview.startsWith("data:image/jpeg;base64,")).toBe(true);
    // DB の photo_previews の上限（16KB）より十分小さい
    expect(preview.length).toBeLessThan(4096);

    const meta = await sharp(decode(preview)).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(PREVIEW_LONG_SIDE);
  });

  it("向きを画素に反映してから小さくし、位置情報などのメタデータは付けない", async () => {
    const meta = await sharp(
      decode(await makePhotoPreview(await portraitWithLocation())),
    ).metadata();
    // 縦 400 × 横 300 を時計回りに回すと、横長（横 400 × 縦 300）になる
    expect([meta.width, meta.height]).toEqual([PREVIEW_LONG_SIDE, 15]);
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
  });

  it("透明な部分のある PNG も、白い背景の JPEG にする", async () => {
    const png = await sharp({
      create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const meta = await sharp(decode(await makePhotoPreview(png))).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.hasAlpha).toBe(false);
  });
});
