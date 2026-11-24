import { render, screen } from "@testing-library/react-native";
import { UpdateRequired } from "./update-required";

describe("UpdateRequired", () => {
  it("アップデートをお願いし、いまのバージョンと必要なバージョンを出す", async () => {
    await render(<UpdateRequired current="0.1.0" minimum="0.2.0" />);
    expect(screen.getByRole("header", { name: "アップデートをお願いします" })).toBeTruthy();
    expect(screen.getByText("いまのバージョン：0.1.0")).toBeTruthy();
    expect(screen.getByText("必要なバージョン：0.2.0 以上")).toBeTruthy();
  });
});
