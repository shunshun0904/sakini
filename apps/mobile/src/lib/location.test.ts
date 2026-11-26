import * as Location from "expo-location";
import { LocationFailureError, readApproximateCell, refreshLocationIfDue } from "./location";

jest.mock("expo-location", () => ({
  Accuracy: { Low: 2 },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const mocked = Location as jest.Mocked<typeof Location>;

function permission(status: "granted" | "denied" | "undetermined", canAskAgain = true) {
  return { status, canAskAgain, granted: status === "granted", expires: "never" } as never;
}

function at(latitude: number, longitude: number) {
  return { coords: { latitude, longitude }, timestamp: 0 } as never;
}

describe("端末の位置情報（設計判断 118）", () => {
  beforeEach(() => jest.clearAllMocks());

  it("許可があれば、おおよその精度で取り、その場でマスの番号に丸める", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("granted"));
    mocked.getCurrentPositionAsync.mockResolvedValue(at(35.681236, 139.767125));
    await expect(readApproximateCell({ ask: false })).resolves.toEqual({ lat: 1784, lng: 5590 });
    expect(mocked.getCurrentPositionAsync).toHaveBeenCalledWith({
      accuracy: Location.Accuracy.Low,
    });
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("説明に同意したあと（ask）だけ、許可を求める。断られたら denied", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("undetermined"));
    mocked.requestForegroundPermissionsAsync.mockResolvedValue(permission("denied"));
    await expect(readApproximateCell({ ask: false })).rejects.toMatchObject({ reason: "denied" });
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    await expect(readApproximateCell({ ask: true })).rejects.toMatchObject({ reason: "denied" });
    expect(mocked.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it("取れなければ unavailable、日本のまわりの外なら outside", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("granted"));
    mocked.getCurrentPositionAsync.mockRejectedValueOnce(new Error("timeout"));
    await expect(readApproximateCell({ ask: false })).rejects.toMatchObject({
      reason: "unavailable",
    });
    mocked.getCurrentPositionAsync.mockResolvedValueOnce(at(51.5074, -0.1278));
    const failure = await readApproximateCell({ ask: false }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(LocationFailureError);
    expect((failure as LocationFailureError).message).toBe("位置情報は、日本の中でだけ使えます。");
  });

  it("開いたときの更新は、使っていて、12時間たっていて、許可があるときだけ。許可は求めない", async () => {
    const api = { getLocation: jest.fn(), updateLocation: jest.fn(async () => ({})) };
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("granted"));
    mocked.getCurrentPositionAsync.mockResolvedValue(at(35.465833, 139.6225));

    api.getLocation.mockResolvedValueOnce({ enabled: false, maxDistanceKm: null, updatedAt: null });
    await refreshLocationIfDue(api as never);
    api.getLocation.mockResolvedValueOnce({
      enabled: true,
      maxDistanceKm: null,
      updatedAt: new Date().toISOString(),
    });
    await refreshLocationIfDue(api as never);
    expect(api.updateLocation).not.toHaveBeenCalled();

    api.getLocation.mockResolvedValueOnce({
      enabled: true,
      maxDistanceKm: 30,
      updatedAt: "2026-01-01T00:00:00Z",
    });
    await refreshLocationIfDue(api as never);
    expect(api.updateLocation).toHaveBeenCalledWith({ cell: { lat: 1773, lng: 5584 } });

    // 許可が取り消されていれば、更新もしないし、許可も求めない
    api.updateLocation.mockClear();
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("denied"));
    api.getLocation.mockResolvedValueOnce({
      enabled: true,
      maxDistanceKm: 30,
      updatedAt: "2026-01-01T00:00:00Z",
    });
    await refreshLocationIfDue(api as never);
    expect(api.updateLocation).not.toHaveBeenCalled();
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });
});
