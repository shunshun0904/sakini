import { renderHook } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import { useActivityHeartbeat } from "./activity";

describe("useActivityHeartbeat（設計判断 124）", () => {
  let listeners: ((state: AppStateStatus) => void)[];
  let now: number;

  beforeEach(() => {
    listeners = [];
    now = Date.parse("2026-11-26T12:00:00Z");
    jest.spyOn(Date, "now").mockImplementation(() => now);
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, handler) => {
      listeners.push(handler as (state: AppStateStatus) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("起動したときに記録し、前面に戻ったときは前の記録から1時間たっていれば記録する", async () => {
    const rpc = jest.fn(async () => ({ error: null }));
    // RNTL 14 では renderHook が非同期（await する）
    await renderHook(() => useActivityHeartbeat({ rpc }, true));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("touch_activity");

    now += 30 * 60 * 1000;
    listeners.forEach((listener) => listener("active"));
    expect(rpc).toHaveBeenCalledTimes(1);

    now += 31 * 60 * 1000;
    listeners.forEach((listener) => listener("background"));
    expect(rpc).toHaveBeenCalledTimes(1);
    listeners.forEach((listener) => listener("active"));
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("記録できなかったときは、次に前面に戻ったときにまた試す", async () => {
    const rpc = jest.fn(async () => ({ error: { message: "network" } }));
    await renderHook(() => useActivityHeartbeat({ rpc }, true));
    await flush();
    listeners.forEach((listener) => listener("active"));
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("ログインしていなければ記録しない", async () => {
    const rpc = jest.fn(async () => ({ error: null }));
    await renderHook(() => useActivityHeartbeat({ rpc }, false));
    expect(rpc).not.toHaveBeenCalled();
  });
});
