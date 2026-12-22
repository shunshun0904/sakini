import { fireEvent, render, screen } from "@testing-library/react-native";
import { VOICE_REQUEST_TEXT } from "@sakini/shared";
import { VoiceRequestAction, VoiceRequestList } from "./voice-request";

describe("「私らしくない」（設計判断 251）", () => {
  it("押すと1行の欄が開き、送ると反映の時期を伝える", async () => {
    const onSubmit = jest.fn(async () => undefined);
    await render(<VoiceRequestAction content="週末は登山です" saved={false} onSubmit={onSubmit} />);
    await fireEvent.press(
      screen.getByRole("button", { name: VOICE_REQUEST_TEXT.openLabel("週末は登山です") }),
    );
    await fireEvent.press(screen.getByRole("button", { name: VOICE_REQUEST_TEXT.submit }));
    expect(screen.getByText(VOICE_REQUEST_TEXT.empty)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText(VOICE_REQUEST_TEXT.label), "くだけて話して");
    await fireEvent.press(screen.getByRole("button", { name: VOICE_REQUEST_TEXT.submit }));
    expect(onSubmit).toHaveBeenCalledWith("くだけて話して");
    expect(await screen.findByText(VOICE_REQUEST_TEXT.done)).toBeTruthy();
  });

  it("もう残した発言には、残したことだけを出す", async () => {
    await render(<VoiceRequestAction content="x" saved onSubmit={jest.fn()} />);
    expect(screen.getByText(VOICE_REQUEST_TEXT.saved)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("一覧から消せる", async () => {
    const onRemove = jest.fn(async () => undefined);
    await render(
      <VoiceRequestList items={[{ id: "v1", request: "短めに話して" }]} onRemove={onRemove} />,
    );
    await fireEvent.press(
      screen.getByRole("button", { name: VOICE_REQUEST_TEXT.removeLabel("短めに話して") }),
    );
    expect(onRemove).toHaveBeenCalledWith("v1");
    expect(screen.queryByText("短めに話して")).toBeNull();
  });
});
