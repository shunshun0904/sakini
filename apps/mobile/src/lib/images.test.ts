import { ImageManipulator } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { chooseFromLibrary, prepareJpeg, takePhoto, uploadJpeg } from "./images";
import type { AppSupabase } from "./supabase";

jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
jest.mock("expo-image-picker", () => ({
  CameraType: { front: "front", back: "back" },
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg", PNG: "png" },
  ImageManipulator: { manipulate: jest.fn() },
}));

const picker = jest.mocked(ImagePicker);
const asset = { uri: "file:///a.jpg", width: 4000, height: 3000 };

describe("takePhoto・chooseFromLibrary", () => {
  beforeEach(() => jest.clearAllMocks());

  it("自撮りは前のカメラで撮る。撮れたら場所と大きさを返す", async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({
      granted: true,
      canAskAgain: true,
    } as never);
    picker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [asset] } as never);
    expect(await takePhoto("front")).toEqual({ status: "picked", image: asset });
    expect(picker.launchCameraAsync).toHaveBeenCalledWith(
      expect.objectContaining({ cameraType: "front", mediaTypes: ["images"] }),
    );
  });

  it("カメラが許可されなければ撮らない", async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: false,
    } as never);
    expect(await takePhoto("back")).toEqual({ status: "denied", canAskAgain: false });
    expect(picker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it("写真から選ぶ（やめたら canceled）", async () => {
    picker.launchImageLibraryAsync.mockResolvedValueOnce({ canceled: true, assets: null } as never);
    expect(await chooseFromLibrary()).toEqual({ status: "canceled" });
    picker.launchImageLibraryAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [asset],
    } as never);
    expect(await chooseFromLibrary()).toEqual({ status: "picked", image: asset });
  });
});

describe("prepareJpeg", () => {
  it("読み込むときに長い辺を縮め、JPEG で書き出し、使い終えたら手放す", async () => {
    const image = {
      saveAsync: jest.fn().mockResolvedValue({ uri: "file:///out.jpg", base64: "/9j/" }),
      release: jest.fn(),
    };
    const context = { renderAsync: jest.fn().mockResolvedValue(image), release: jest.fn() };
    jest.mocked(ImageManipulator.manipulate).mockReturnValue(context as never);

    const data = await prepareJpeg("file:///a.jpg", 1600);
    expect(Array.from(new Uint8Array(data))).toEqual([0xff, 0xd8, 0xff]);
    expect(ImageManipulator.manipulate).toHaveBeenCalledWith("file:///a.jpg", {
      maxWidth: 1600,
      maxHeight: 1600,
    });
    expect(image.saveAsync).toHaveBeenCalledWith({ format: "jpeg", compress: 0.85, base64: true });
    expect(image.release).toHaveBeenCalled();
    expect(context.release).toHaveBeenCalled();
  });
});

describe("uploadJpeg", () => {
  function fakeStorage(error: unknown = null) {
    const upload = jest.fn().mockResolvedValue({ data: {}, error });
    const supabase = { storage: { from: jest.fn(() => ({ upload })) } } as unknown as AppSupabase;
    return { supabase, upload };
  }

  it("本人のフォルダへ JPEG として送り、パスを返す", async () => {
    const { supabase, upload } = fakeStorage();
    const data = new ArrayBuffer(10);
    expect(await uploadJpeg(supabase, "id-documents", "u1", data)).toBe(
      "u1/00000000-0000-4000-8000-000000000001.jpg",
    );
    expect(upload).toHaveBeenCalledWith("u1/00000000-0000-4000-8000-000000000001.jpg", data, {
      contentType: "image/jpeg",
      upsert: false,
    });
  });

  it("空・大きすぎる・送れないときは null", async () => {
    const { supabase, upload } = fakeStorage();
    expect(await uploadJpeg(supabase, "photos", "u1", new ArrayBuffer(0))).toBeNull();
    expect(
      await uploadJpeg(supabase, "photos", "u1", new ArrayBuffer(10 * 1024 * 1024 + 1)),
    ).toBeNull();
    expect(upload).not.toHaveBeenCalled();
    const failing = fakeStorage({ message: "denied" });
    expect(await uploadJpeg(failing.supabase, "photos", "u1", new ArrayBuffer(10))).toBeNull();
  });
});
