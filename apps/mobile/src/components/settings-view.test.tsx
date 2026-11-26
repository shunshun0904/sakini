import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import { EMAIL_CHANGE_TEXT, PATHS, type SettingsResponse } from "@sakini/shared";
import type { SettingsData } from "@/lib/settings";
import { SettingsView } from "./settings-view";

const active: SettingsData = {
  email: "yuta@example.com",
  pendingEmail: null,
  status: "active",
  emailNotifications: true,
  pushNotifications: true,
  canPause: true,
  inService: true,
  blocked: false,
  canOpenAgent: true,
  location: null,
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderSettings(
  data: SettingsData,
  {
    onUpdate = jest.fn(
      async (body: {
        emailNotifications?: boolean;
        pushNotifications?: boolean;
        agentPaused?: boolean;
        discoverable?: boolean;
      }) =>
        ({
          emailNotifications: body.emailNotifications ?? data.emailNotifications,
          pushNotifications: body.pushNotifications ?? data.pushNotifications,
          // さがすに出るか（設計判断 122）。アプリの設定の画面に足すまでは、既定のオン
          discoverable: body.discoverable ?? true,
          status:
            body.agentPaused === undefined ? data.status : body.agentPaused ? "paused" : "active",
        }) satisfies SettingsResponse,
    ),
    onDelete = jest.fn(async () => undefined),
    onChangeEmail = jest.fn(async () => undefined),
  }: {
    onUpdate?: jest.Mock;
    onDelete?: jest.Mock;
    onChangeEmail?: jest.Mock;
  } = {},
) {
  const onOpenPage = jest.fn();
  const onOpenProfile = jest.fn();
  const onSignOut = jest.fn();
  await render(
    <SettingsView
      data={data}
      onUpdate={onUpdate}
      onOpenPage={onOpenPage}
      onOpenProfile={onOpenProfile}
      onSignOut={onSignOut}
      onDelete={onDelete}
      onChangeEmail={onChangeEmail}
    />,
  );
  return { onUpdate, onOpenPage, onOpenProfile, onSignOut, onDelete, onChangeEmail };
}

describe("SettingsView", () => {
  it("メールアドレスと状態を出し、有料会員の申し込みは出さない", async () => {
    await renderSettings(active);
    expect(screen.getByText("yuta@example.com")).toBeTruthy();
    expect(screen.getByText("利用中")).toBeTruthy();
    // ストアの決まりで、アプリからは Stripe の購入・お支払いの管理へ導かない（設計判断 70）
    expect(screen.queryByText(/有料会員/)).toBeNull();
    expect(screen.queryByText(/料金/)).toBeNull();
  });

  it("位置情報の欄は、登録が済んで操作を渡されたときだけ出す（設計判断 118）", async () => {
    await renderSettings(active);
    expect(screen.queryByText("位置情報（おおよその場所）")).toBeNull();
    await render(
      <SettingsView
        data={{ ...active, location: { enabled: false, maxDistanceKm: null, updatedAt: null } }}
        onUpdate={jest.fn()}
        onOpenPage={jest.fn()}
        onOpenProfile={jest.fn()}
        onSignOut={jest.fn()}
        onDelete={jest.fn()}
        onChangeEmail={jest.fn()}
        location={{
          start: jest.fn(),
          refresh: jest.fn(),
          choose: jest.fn(),
          stop: jest.fn(),
          isDenied: jest.fn(async () => false),
          openSettings: jest.fn(),
        }}
      />,
    );
    expect(screen.getByText("位置情報（おおよその場所）")).toBeTruthy();
    expect(screen.getByRole("button", { name: "位置情報を使う" })).toBeTruthy();
  });

  it("Google Play で定期購入を持っていれば、管理の画面への入口だけを出す（設計判断 106）", async () => {
    const onManageSubscription = jest.fn();
    await render(
      <SettingsView
        data={active}
        onUpdate={jest.fn()}
        onOpenPage={jest.fn()}
        onOpenProfile={jest.fn()}
        onSignOut={jest.fn()}
        onDelete={jest.fn(async () => undefined)}
        onChangeEmail={jest.fn(async () => undefined)}
        onManageSubscription={onManageSubscription}
      />,
    );
    await fireEvent.press(screen.getByText("Google Play の定期購入を管理"));
    expect(onManageSubscription).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/料金|円/)).toBeNull();
  });

  it("プッシュ通知を切り替えると保存する（設計判断 102）", async () => {
    const { onUpdate } = await renderSettings(active);
    await fireEvent(screen.getByRole("switch", { name: "プッシュ通知" }), "valueChange", false);
    expect(onUpdate).toHaveBeenCalledWith({ pushNotifications: false });
    expect(screen.getByRole("switch", { name: "プッシュ通知" }).props.value).toBe(false);
  });

  it("メール通知を切り替えると保存し、お休みを入れると状態も変わる", async () => {
    const { onUpdate } = await renderSettings(active);
    await fireEvent(screen.getByRole("switch", { name: "メール通知" }), "valueChange", false);
    expect(onUpdate).toHaveBeenCalledWith({ emailNotifications: false });
    expect(screen.getByRole("switch", { name: "メール通知" }).props.value).toBe(false);

    await fireEvent(
      screen.getByRole("switch", { name: "お相手探しをお休みする" }),
      "valueChange",
      true,
    );
    expect(onUpdate).toHaveBeenLastCalledWith({ agentPaused: true });
    expect(screen.getByText("一時停止中")).toBeTruthy();
  });

  it("保存できなければ元に戻し、理由を出す", async () => {
    const onUpdate = jest.fn(async () => {
      throw new ApiError("rate_limited", "回数が多すぎます。しばらくしてからお試しください。", 429);
    });
    await renderSettings(active, { onUpdate });
    await fireEvent(screen.getByRole("switch", { name: "メール通知" }), "valueChange", false);
    expect(screen.getByRole("switch", { name: "メール通知" }).props.value).toBe(true);
    expect(screen.getByText("回数が多すぎます。しばらくしてからお試しください。")).toBeTruthy();
  });

  it("登録の途中は、お休みを切り替えられず、プロフィールの案内も出さない", async () => {
    await renderSettings({ ...active, status: "onboarding", canPause: false, inService: false });
    expect(screen.getByRole("switch", { name: "お相手探しをお休みする" }).props.disabled).toBe(
      true,
    );
    expect(screen.queryByText("プロフィール")).toBeNull();
  });

  it("プロフィールの変更（質問票・写真・あなたのAI・地域）は、アプリの画面で開く", async () => {
    const { onOpenProfile, onOpenPage } = await renderSettings(active);
    await fireEvent.press(screen.getByRole("link", { name: "プロフィール（質問票）と写真の編集" }));
    await fireEvent.press(screen.getByRole("link", { name: "写真の追加・削除" }));
    await fireEvent.press(screen.getByRole("link", { name: "あなたのAIの確認・作り直し" }));
    await fireEvent.press(screen.getByRole("link", { name: "お住まいの地域" }));
    expect(onOpenProfile.mock.calls).toEqual([["questionnaire"], ["photos"], ["agent"], ["area"]]);
    expect(onOpenPage).not.toHaveBeenCalled();
    expect(screen.queryByText(/ブラウザ/)).toBeNull();
  });

  it("質問票を答え終える前は、あなたのAIの画面を出さない", async () => {
    await renderSettings({ ...active, canOpenAgent: false });
    expect(screen.queryByRole("link", { name: "あなたのAIの確認・作り直し" })).toBeNull();
  });

  it("規約などは、決めた画面だけをアプリ用の表示で開く", async () => {
    const { onOpenPage } = await renderSettings(active);
    for (const [label, page] of [
      ["利用規約", PATHS.terms],
      ["プライバシーポリシー", PATHS.privacy],
      ["運営者情報", PATHS.about],
      ["お問い合わせ", PATHS.contact],
      ["安全への取り組み", PATHS.safety],
    ] as const) {
      await fireEvent.press(screen.getByRole("link", { name: label }));
      expect(onOpenPage).toHaveBeenLastCalledWith(page);
    }
    expect(onOpenPage).toHaveBeenCalledTimes(5);
  });

  it("ログアウトを押すと、ログアウトする", async () => {
    const { onSignOut } = await renderSettings(active);
    await fireEvent.press(screen.getByText("ログアウト"));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("退会は、元に戻せないことを確かめてからでないと押せない", async () => {
    const { onDelete } = await renderSettings(active);
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    expect(
      screen.getByText("退会すると、次の情報を削除し、ログインできなくなります。"),
    ).toBeTruthy();

    await fireEvent.press(screen.getByText("退会する"));
    expect(onDelete).not.toHaveBeenCalled();

    await fireEvent.press(
      screen.getByRole("checkbox", { name: "退会すると元に戻せないことを理解しました" }),
    );
    await fireEvent.press(screen.getByText("退会する"));
    expect(onDelete).toHaveBeenCalledTimes(1);
    // 理由は任意（選ばなくても退会できる）
    expect(onDelete).toHaveBeenCalledWith([], "");
  });

  it("退会の理由と一言を選んで書くと、一緒に渡す（設計判断 94）", async () => {
    const { onDelete } = await renderSettings(active);
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    await fireEvent.press(screen.getByRole("checkbox", { name: "料金が合わない" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: "その他" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: "その他" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: "ほかでお相手が見つかった" }));
    await fireEvent.changeText(screen.getByLabelText("ひとこと（任意。500文字まで）"), "高かった");
    await fireEvent.press(
      screen.getByRole("checkbox", { name: "退会すると元に戻せないことを理解しました" }),
    );
    await fireEvent.press(screen.getByText("退会する"));
    expect(onDelete).toHaveBeenCalledWith(["price", "found_elsewhere"], "高かった");
  });

  it("退会できなければ、理由を出す", async () => {
    const onDelete = jest.fn(async () => {
      throw new ApiError(
        "internal_error",
        "有料会員の解約ができなかったため、退会できませんでした。お問い合わせください。",
        500,
      );
    });
    await renderSettings(active, { onDelete });
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    await fireEvent.press(
      screen.getByRole("checkbox", { name: "退会すると元に戻せないことを理解しました" }),
    );
    await fireEvent.press(screen.getByText("退会する"));
    expect(screen.getByText(/退会できませんでした/)).toBeTruthy();
  });

  it("利用できない人には、切り替えと退会を出さない", async () => {
    await renderSettings({ ...active, status: "banned", canPause: false, blocked: true });
    expect(screen.getByText("現在、このアカウントはご利用いただけません")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "メール通知" })).toBeNull();
    expect(screen.queryByText("退会の手続きへ")).toBeNull();
    expect(screen.getByText("ログアウト")).toBeTruthy();
  });

  it("メールアドレスの変更：新しいアドレスを確かめてから、確認のメールを送る", async () => {
    const { onChangeEmail } = await renderSettings(active);
    await fireEvent.press(screen.getByRole("button", { name: "メールアドレスを変更する" }));
    const input = () => screen.getByLabelText(EMAIL_CHANGE_TEXT.label);
    // 形式が違う・今と同じなら送らない
    await fireEvent.changeText(input(), "yuta@");
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }));
    expect(screen.getByText("メールアドレスの形式が正しくありません")).toBeTruthy();
    await fireEvent.changeText(input(), " YUTA@example.com ");
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }));
    expect(screen.getByText(EMAIL_CHANGE_TEXT.same)).toBeTruthy();
    expect(onChangeEmail).not.toHaveBeenCalled();

    await fireEvent.changeText(input(), " Yuta.New@Example.com ");
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }));
    expect(onChangeEmail).toHaveBeenCalledWith("yuta.new@example.com");
    expect(await screen.findByText(EMAIL_CHANGE_TEXT.sent("yuta.new@example.com"))).toBeTruthy();
  });

  it("メールアドレスの変更：送れなければ理由を出す。確認待ちならそれを出す", async () => {
    const onChangeEmail = jest.fn(async () => {
      throw new Error("このメールアドレスには変更できません。別のメールアドレスをお試しください。");
    });
    await renderSettings({ ...active, pendingEmail: "wait@example.com" }, { onChangeEmail });
    expect(screen.getByText(EMAIL_CHANGE_TEXT.pending("wait@example.com"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "メールアドレスを変更する" }));
    await fireEvent.changeText(screen.getByLabelText(EMAIL_CHANGE_TEXT.label), "taken@example.com");
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }));
    expect(
      await screen.findByText(
        "このメールアドレスには変更できません。別のメールアドレスをお試しください。",
      ),
    ).toBeTruthy();
  });
});
