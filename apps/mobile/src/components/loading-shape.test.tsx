import { render, screen } from "@testing-library/react-native";
import { LoadingShape, type LoadingKind } from "./loading-shape";

describe("LoadingShape（読み込み中の枠）", () => {
  it.each<LoadingKind>(["home", "card", "rows", "profile", "chat"])(
    "%s の形を出し、読み上げは「読み込んでいます」の1回だけにする",
    async (kind) => {
      await render(<LoadingShape kind={kind} />);
      expect(screen.getByRole("progressbar", { name: "読み込んでいます" })).toBeTruthy();
      expect(screen.getByTestId(`loading-${kind}`)).toBeTruthy();
      expect(screen.queryByText(/./)).toBeNull();
    },
  );
});
