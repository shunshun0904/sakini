import { fireEvent, render, screen } from "@testing-library/react-native";
import {
  AGE_DUPLICATE_TEXT,
  AGE_REJECT_REASON_DUPLICATE,
  AGE_REJECT_REASON_UNAVAILABLE,
  AGE_RETRY_BLOCKED_TEXT,
  AGE_STEP_TEXT,
  AGE_UNAVAILABLE_TEXT,
  ID_DOCUMENT_TEXT,
  PATHS,
  PERSON_NAME_TEXT,
  REVERIFICATION_TEXT,
  documentImageHelp,
} from "@sakini/shared";
import type { PickResult } from "@/lib/images";
import { AgeBlockedView, AgeFormView, AgeStatusView } from "./age-view";

const TODAY = "2026-11-24";
const picked = (uri: string): PickResult => ({
  status: "picked",
  image: { uri, width: 1200, height: 900 },
});

async function chooseBirthDate(year: string, month: string, day: string) {
  await fireEvent.press(screen.getByRole("button", { name: "生まれた年：未選択" }));
  await fireEvent.press(screen.getByRole("radio", { name: year }));
  await fireEvent.press(screen.getByRole("button", { name: "生まれた月：未選択" }));
  await fireEvent.press(screen.getByRole("radio", { name: month }));
  await fireEvent.press(screen.getByRole("button", { name: "生まれた日：未選択" }));
  await fireEvent.press(screen.getByRole("radio", { name: day }));
}

/** 書類のとおりの姓・名を入れる（設計判断 188） */
async function enterName(family: string, given = "") {
  await fireEvent.changeText(screen.getByLabelText(PERSON_NAME_TEXT.familyLabel), family);
  if (given) await fireEvent.changeText(screen.getByLabelText(PERSON_NAME_TEXT.givenLabel), given);
}

function renderForm(overrides: Partial<Parameters<typeof AgeFormView>[0]> = {}) {
  const props = {
    pose: "peace" as const,
    initialBirthDate: null,
    rejectReason: null,
    today: TODAY,
    onPickDocument: jest.fn().mockResolvedValue(picked("file:///document.jpg")),
    onTakeSelfie: jest.fn().mockResolvedValue(picked("file:///selfie.jpg")),
    onOpenSettings: jest.fn(),
    onSubmit: jest.fn().mockResolvedValue(null),
    ...overrides,
  };
  return { props, view: render(<AgeFormView {...props} />) };
}

describe("AgeFormView", () => {
  it("あなたのAIができてから来たら、最後の手続きだと伝える（設計判断 135）", async () => {
    const { view } = renderForm({ agentReady: true });
    await view;
    expect(screen.getByText(`${AGE_STEP_TEXT.readyPrefix}${AGE_STEP_TEXT.lead}`)).toBeTruthy();
    await renderForm().view;
    expect(screen.getByText(AGE_STEP_TEXT.lead)).toBeTruthy();
  });

  it("書類の種類・お名前・生年月日・書類の画像・自撮りがそろうと申請できる", async () => {
    const { props, view } = renderForm();
    await view;
    expect(screen.getByText("ピースサインを顔の横に")).toBeTruthy();
    const submit = screen.getByRole("button", { name: "提出する" });
    await fireEvent.press(submit);
    expect(props.onSubmit).not.toHaveBeenCalled();

    // 撮る所と要らない所は、選んだ書類で変わる（設計判断 167）。外国のパスポートも使える（設計判断 184）
    expect(screen.getByText(ID_DOCUMENT_TEXT.help)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "在留カード・特別永住者証明書" })).toBeTruthy();
    expect(screen.getByText(documentImageHelp(null))).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "マイナンバーカード（表面のみ）" }));
    expect(screen.getByText("裏面（個人番号）は撮影しないでください")).toBeTruthy();
    expect(screen.getByText(/表面の全体を撮影してください。裏面は要りません。/)).toBeTruthy();
    expect(screen.getByText(PERSON_NAME_TEXT.help)).toBeTruthy();
    await enterName(" 山田 ", "太郎");
    await chooseBirthDate("1995年", "4月", "3日");
    await fireEvent.press(screen.getByRole("button", { name: "書類を撮影する" }));
    expect(props.onPickDocument).toHaveBeenCalledWith("camera");
    await fireEvent.press(screen.getByRole("button", { name: "自撮りを撮影する" }));
    expect(props.onTakeSelfie).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("顔認証の自撮り")).toBeTruthy();

    await fireEvent.press(submit);
    expect(props.onSubmit).toHaveBeenCalledWith({
      documentType: "my_number_card",
      birthDate: "1995-04-03",
      familyName: "山田",
      givenName: "太郎",
      document: { uri: "file:///document.jpg", width: 1200, height: 900 },
      selfie: { uri: "file:///selfie.jpg", width: 1200, height: 900 },
    });
  });

  it("お名前は書類のとおりに。姓がないと申請できず、数字や記号だけの名前ははじく（設計判断 188）", async () => {
    const { props, view } = renderForm({ initialBirthDate: "1990-01-15" });
    await view;
    await fireEvent.press(screen.getByRole("radio", { name: "パスポート" }));
    await fireEvent.press(screen.getByRole("button", { name: "書類を撮影する" }));
    await fireEvent.press(screen.getByRole("button", { name: "自撮りを撮影する" }));
    const submit = screen.getByRole("button", { name: "提出する" });
    await fireEvent.press(submit);
    expect(props.onSubmit).not.toHaveBeenCalled();
    await enterName("YAMADA", "TARO2");
    await fireEvent.press(submit);
    expect(await screen.findByText("お名前の欄を確かめてください。")).toBeTruthy();
    expect(screen.getByText(/名は、書類に書かれているとおりに文字で入れてください/)).toBeTruthy();
    expect(props.onSubmit).not.toHaveBeenCalled();
    // 書類に名がない方は、名を空のまま出せる
    await fireEvent.changeText(screen.getByLabelText(PERSON_NAME_TEXT.givenLabel), "");
    await fireEvent.press(submit);
    expect(props.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ familyName: "YAMADA", givenName: "" }),
    );
  });

  it("書類は写真から選べる。自撮りはカメラだけ（写真から選ぶボタンは書類の欄だけ）", async () => {
    const { props, view } = renderForm();
    await view;
    expect(screen.getAllByRole("button", { name: "写真から選ぶ" })).toHaveLength(1);
    await fireEvent.press(screen.getByRole("button", { name: "写真から選ぶ" }));
    expect(props.onPickDocument).toHaveBeenCalledWith("library");
    expect(screen.getByRole("button", { name: "写真から選び直す" })).toBeTruthy();
    expect(screen.getByText(/保存してある写真は使えません/)).toBeTruthy();
  });

  it("18歳未満の生年月日では申請しない", async () => {
    const { props, view } = renderForm({ initialBirthDate: "2008-11-25" });
    await view;
    await fireEvent.press(screen.getByRole("radio", { name: "運転免許証" }));
    await enterName("山田");
    await fireEvent.press(screen.getByRole("button", { name: "書類を撮影する" }));
    await fireEvent.press(screen.getByRole("button", { name: "自撮りを撮影する" }));
    await fireEvent.press(screen.getByRole("button", { name: "提出する" }));
    expect(await screen.findByText("18歳未満の方はご利用いただけません。")).toBeTruthy();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("カメラの使用が許可されていなければ、端末の設定を開けるようにする", async () => {
    const { props, view } = renderForm({
      onTakeSelfie: jest.fn().mockResolvedValue({ status: "denied", canAskAgain: false }),
    });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "自撮りを撮影する" }));
    expect(screen.getByText("カメラを使えません")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "端末の設定を開く" }));
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("却下されていたら理由を出し、申請できなければ理由を出す", async () => {
    const { view } = renderForm({
      rejectReason: "書類の文字が読み取れませんでした",
      initialBirthDate: "1990-01-15",
      onSubmit: jest.fn().mockResolvedValue("画像をアップロードできませんでした。"),
    });
    await view;
    expect(screen.getByText("提出いただいた書類・自撮りでは確認できませんでした")).toBeTruthy();
    expect(screen.getByText(/理由：書類の文字が読み取れませんでした/)).toBeTruthy();
    // 前に入れた生年月日が入っている
    expect(screen.getByRole("button", { name: "生まれた年：1990年" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "パスポート" }));
    expect(screen.getByText(/顔写真のページの全体を撮影してください。/)).toBeTruthy();
    await enterName("YAMADA", "TARO");
    await fireEvent.press(screen.getByRole("button", { name: "書類を撮影する" }));
    await fireEvent.press(screen.getByRole("button", { name: "自撮りを撮影する" }));
    await fireEvent.press(screen.getByRole("button", { name: "提出する" }));
    expect(await screen.findByText("画像をアップロードできませんでした。")).toBeTruthy();
  });
});

describe("AgeStatusView", () => {
  const latest = {
    status: "pending" as const,
    documentType: "drivers_license" as const,
    rejectReason: null,
    createdAt: "2026-11-24T03:05:00Z",
  };

  it("審査中は、提出した書類と日時を出し、ほかの手続きへ進める", async () => {
    const onNext = jest.fn();
    await render(
      <AgeStatusView approved={false} latest={latest} next={PATHS.profile} onNext={onNext} />,
    );
    expect(screen.getByText("年齢確認の審査中です")).toBeTruthy();
    expect(screen.getByText(AGE_STEP_TEXT.pendingWithStepsLeft)).toBeTruthy();
    expect(screen.getByText("運転免許証")).toBeTruthy();
    expect(screen.getByText("2026/11/24 12:05")).toBeTruthy();
    expect(screen.getByText("審査待ち")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "次へ進む" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("ほかの手続きが済んでいれば「ホームへ」。承認済みなら完了を出す", async () => {
    await render(
      <AgeStatusView approved={false} latest={latest} next={PATHS.age} onNext={jest.fn()} />,
    );
    // あなたのAIまで済んでいる（設計判断 135 の順番）
    expect(screen.getByText(AGE_STEP_TEXT.pendingReady)).toBeTruthy();
    expect(screen.getByRole("button", { name: "ホームへ" })).toBeTruthy();
    await render(
      <AgeStatusView
        approved
        latest={{ ...latest, status: "approved" }}
        next={PATHS.home}
        onNext={jest.fn()}
      />,
    );
    expect(screen.getByText("年齢確認が完了しています")).toBeTruthy();
    expect(screen.getByText("承認済み")).toBeTruthy();
  });
});

describe("AgeBlockedView", () => {
  it("出し直しの上限に達したことと前回の理由を出し、お問い合わせへ案内する", async () => {
    const onOpenContact = jest.fn();
    await render(
      <AgeBlockedView rejectReason="書類の文字が読めません" onOpenContact={onOpenContact} />,
    );
    expect(screen.getByText(AGE_RETRY_BLOCKED_TEXT.title)).toBeTruthy();
    expect(screen.getByText("前回の理由：書類の文字が読めません")).toBeTruthy();
    // 出し直しのフォーム（書類の選択や自撮り）は出さない
    expect(screen.queryByText("提出する")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "お問い合わせ" }));
    expect(onOpenContact).toHaveBeenCalledTimes(1);
  });

  it("同じ人の登録として却下されたら、その文言でお問い合わせへ案内する（設計判断 188）", async () => {
    await render(
      <AgeBlockedView rejectReason={AGE_REJECT_REASON_DUPLICATE} onOpenContact={jest.fn()} />,
    );
    expect(screen.getByText(AGE_DUPLICATE_TEXT.title)).toBeTruthy();
    expect(screen.getByText(AGE_DUPLICATE_TEXT.body)).toBeTruthy();
    expect(screen.queryByText(/前回の理由/)).toBeNull();
    await render(
      <AgeBlockedView rejectReason={AGE_REJECT_REASON_UNAVAILABLE} onOpenContact={jest.fn()} />,
    );
    expect(screen.getByText(AGE_UNAVAILABLE_TEXT.body)).toBeTruthy();
    expect(screen.queryByText(AGE_RETRY_BLOCKED_TEXT.title)).toBeNull();
  });
});

describe("本人確認のやり直し（設計判断 83）", () => {
  it("フォームの上に、やり直しのお願いを出す", async () => {
    await renderForm({ reverification: true }).view;
    expect(await screen.findByText(REVERIFICATION_TEXT.title)).toBeTruthy();
    expect(screen.getByText(REVERIFICATION_TEXT.body)).toBeTruthy();
  });

  it("出し直したあとは、やり直しの審査中と出す", async () => {
    await render(
      <AgeStatusView
        approved={false}
        reverification
        latest={{
          status: "pending",
          documentType: "passport",
          rejectReason: null,
          createdAt: "2026-11-25T03:05:00Z",
        }}
        next={PATHS.age}
        onNext={jest.fn()}
      />,
    );
    expect(screen.getByText(REVERIFICATION_TEXT.pendingTitle)).toBeTruthy();
    expect(screen.queryByText("年齢確認が完了しています")).toBeNull();
  });
});
