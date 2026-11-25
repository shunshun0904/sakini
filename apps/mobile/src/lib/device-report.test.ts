import { deviceReportSchema } from "@sakini/shared";
import { deviceReport } from "./device-report";

describe("端末の識別子（設計判断 100）", () => {
  it("Android では端末 ID を送る（サーバーの形に合う）", () => {
    const report = deviceReport("android", () => "dd96dec43fb81c97");
    expect(report).toEqual({ platform: "android", deviceId: "dd96dec43fb81c97" });
    expect(deviceReportSchema.safeParse(report).success).toBe(true);
  });

  it("iOS と、読めないときは送らない", () => {
    expect(deviceReport("ios", () => "x")).toBeNull();
    expect(
      deviceReport("android", () => {
        throw new Error("unavailable");
      }),
    ).toBeNull();
    expect(deviceReport("android", () => "")).toBeNull();
  });
});
