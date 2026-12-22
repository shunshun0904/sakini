import { render, screen } from "@testing-library/react-native";
import { AI_PROMISE_SECTIONS, AI_PROMISE_TEXT } from "@sakini/shared";
import { AiPromiseView } from "./ai-promise-view";

describe("AiPromiseView（あなたのAIの約束。設計判断 250）", () => {
  it("Web と同じ見出しと項目、間違えることがある注意を出す", async () => {
    await render(<AiPromiseView />);
    for (const section of AI_PROMISE_SECTIONS) {
      expect(screen.getByRole("header", { name: section.title })).toBeTruthy();
      for (const item of section.items) expect(screen.getByText(`・${item}`)).toBeTruthy();
    }
    expect(screen.getByText(AI_PROMISE_TEXT.note)).toBeTruthy();
  });
});
