import { base64ToArrayBuffer } from "./base64";

function text(buffer: ArrayBuffer): string {
  return String.fromCharCode(...new Uint8Array(buffer));
}

describe("base64ToArrayBuffer", () => {
  it("RFC 4648 の例（端数の長さも）を読める", () => {
    expect(text(base64ToArrayBuffer(""))).toBe("");
    expect(text(base64ToArrayBuffer("Zg=="))).toBe("f");
    expect(text(base64ToArrayBuffer("Zm8="))).toBe("fo");
    expect(text(base64ToArrayBuffer("Zm9v"))).toBe("foo");
    expect(text(base64ToArrayBuffer("Zm9vYg=="))).toBe("foob");
    expect(text(base64ToArrayBuffer("Zm9vYmE="))).toBe("fooba");
    expect(text(base64ToArrayBuffer("Zm9vYmFy"))).toBe("foobar");
  });

  it("0〜255 のすべてのバイトを読める（JPEG の先頭 FF D8 FF も）", () => {
    // 0x00〜0xFF を並べたものの Base64（+ と / も含む）
    const all = Array.from({ length: 256 }, (_, i) => i);
    const encoded = encode(all);
    expect(Array.from(new Uint8Array(base64ToArrayBuffer(encoded)))).toEqual(all);
    expect(Array.from(new Uint8Array(base64ToArrayBuffer("/9j/")))).toEqual([0xff, 0xd8, 0xff]);
  });

  it("改行や空白が入っていても読める", () => {
    expect(text(base64ToArrayBuffer("Zm9v\nYmFy\r\n"))).toBe("foobar");
    expect(text(base64ToArrayBuffer(" Zm9v YmE= "))).toBe("fooba");
  });

  it("Base64 でない文字があれば例外を投げる", () => {
    expect(() => base64ToArrayBuffer("abc$")).toThrow();
    expect(() => base64ToArrayBuffer("abcde")).toThrow();
  });
});

/** テスト用の Base64 への変換（読み取りの結果と比べるため） */
function encode(bytes: number[]): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = bytes.slice(i, i + 3);
    const triple = (a << 16) | (b << 8) | c;
    const rest = bytes.length - i;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += rest > 1 ? alphabet[(triple >> 6) & 63] : "=";
    out += rest > 2 ? alphabet[triple & 63] : "=";
  }
  return out;
}
