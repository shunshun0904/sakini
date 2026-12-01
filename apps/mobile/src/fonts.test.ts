import { bodyFont, fontFamily } from "./fonts";

describe("書体（設計判断 155）", () => {
  it("名前で書いた太さも、500 以上なら Medium、それ以外は Regular にする", () => {
    expect(bodyFont("medium")?.fontFamily).toBe(fontFamily.medium);
    expect(bodyFont("semibold")?.fontFamily).toBe(fontFamily.medium);
    expect(bodyFont(600)?.fontFamily).toBe(fontFamily.medium);
    expect(bodyFont("normal")?.fontFamily).toBe(fontFamily.regular);
    expect(bodyFont("light")?.fontFamily).toBe(fontFamily.regular);
    expect(bodyFont(undefined)?.fontFamily).toBe(fontFamily.regular);
  });

  it("書体を読めなかったときは、何も変えない（端末の書体で続ける）", () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- 書体の状態を、ほかのテストと分けて試す
      const fonts = require("./fonts") as typeof import("./fonts");
      fonts.disableCustomFonts();
      expect(fonts.bodyFont("700")).toBeNull();
    });
  });
});
