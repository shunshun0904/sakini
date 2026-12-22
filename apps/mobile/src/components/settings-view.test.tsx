import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import {
  ACQUAINTANCE_TEXT,
  AI_CHAT_TEXT,
  AUTO_MATCHING_TEXT,
  BLOCK_LIST_TEXT,
  EMAIL_CHANGE_TEXT,
  SIGN_OUT_ALL_TEXT,
  PATHS,
  RESEARCH_TEXT,
  WITHDRAWAL_CHOICE_TEXT,
  type SettingsResponse,
} from "@sakini/shared";
import type { SettingsData } from "@/lib/settings";
import { HelpContext } from "./help-link";
import { SettingsView } from "./settings-view";

const active: SettingsData = {
  email: "yuta@example.com",
  pendingEmail: null,
  status: "active",
  emailNotifications: true,
  pushNotifications: true,
  discoverable: true,
  autoMatching: true,
  researchParticipation: true,
  aiChatOpen: true,
  aiChatEnabled: false,
  canPause: true,
  inService: true,
  blocked: false,
  canOpenAgent: true,
  location: null,
  membership: null,
  refund: null,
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
        researchParticipation?: boolean;
        aiChatOpen?: boolean;
        autoMatching?: boolean;
      }) =>
        ({
          emailNotifications: body.emailNotifications ?? data.emailNotifications,
          pushNotifications: body.pushNotifications ?? data.pushNotifications,
          discoverable: body.discoverable ?? data.discoverable,
          researchParticipation: body.researchParticipation ?? data.researchParticipation,
          aiChatOpen: body.aiChatOpen ?? data.aiChatOpen,
          autoMatching: body.autoMatching ?? data.autoMatching,
          status:
            body.agentPaused === undefined ? data.status : body.agentPaused ? "paused" : "active",
        }) satisfies SettingsResponse,
    ),
    onDelete = jest.fn(async () => undefined),
    onChangeEmail = jest.fn(async () => "sent" as const),
    onRecordChoice = jest.fn(async () => undefined),
    onManageSubscription = null,
    onOpenBlocks = jest.fn(),
    onOpenAcquaintances = jest.fn(),
    onRegisterEmail = jest.fn(),
  }: {
    onUpdate?: jest.Mock;
    onDelete?: jest.Mock;
    onChangeEmail?: jest.Mock;
    onRecordChoice?: jest.Mock;
    onManageSubscription?: jest.Mock | null;
    onOpenBlocks?: jest.Mock | null;
    onOpenAcquaintances?: jest.Mock | null;
    onRegisterEmail?: jest.Mock | null;
  } = {},
) {
  const onOpenPage = jest.fn();
  const onOpenProfile = jest.fn();
  const onSignOut = jest.fn();
  const onSignOutEverywhere = jest.fn(async () => true);
  await render(
    <SettingsView
      data={data}
      onUpdate={onUpdate}
      onOpenPage={onOpenPage}
      onOpenProfile={onOpenProfile}
      onSignOut={onSignOut}
      onSignOutEverywhere={onSignOutEverywhere}
      onDelete={onDelete}
      onRecordChoice={onRecordChoice}
      onChangeEmail={onChangeEmail}
      onManageSubscription={onManageSubscription}
      onOpenBlocks={onOpenBlocks}
      onOpenAcquaintances={onOpenAcquaintances}
      onRegisterEmail={onRegisterEmail}
    />,
  );
  return {
    onOpenBlocks,
    onOpenAcquaintances,
    onRegisterEmail,
    onUpdate,
    onOpenPage,
    onOpenProfile,
    onSignOut,
    onSignOutEverywhere,
    onDelete,
    onChangeEmail,
    onRecordChoice,
  };
}

/** 退会の手前の画面で「退会する」を選び、確認へ進む */
async function chooseWithdraw() {
  await fireEvent.press(screen.getByText("退会の手続きへ"));
  expect(screen.getByText(WITHDRAWAL_CHOICE_TEXT.title)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "退会する" }));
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
        onSignOutEverywhere={jest.fn()}
        onDelete={jest.fn()}
        onRecordChoice={jest.fn(async () => undefined)}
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
        onSignOutEverywhere={jest.fn()}
        onDelete={jest.fn(async () => undefined)}
        onRecordChoice={jest.fn(async () => undefined)}
        onChangeEmail={jest.fn(async () => "sent" as const)}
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

  it("毎晩の自動のAIマッチングは、お休みとは別に切り替えて保存する（設計判断 197）", async () => {
    const toggle = () => screen.getByRole("switch", { name: AUTO_MATCHING_TEXT.settingLabel });
    const { onUpdate } = await renderSettings(active);
    expect(toggle().props.value).toBe(true);
    await fireEvent(toggle(), "valueChange", false);
    expect(onUpdate).toHaveBeenCalledWith({ autoMatching: false });
    expect(toggle().props.value).toBe(false);
    // お休みの状態は変えない
    expect(screen.getByRole("switch", { name: "お相手探しをお休みする" }).props.value).toBe(false);

    // お休み中も切り替えられる（再開してから効く）。登録の途中は切り替えられない
    await renderSettings({ ...active, status: "paused", autoMatching: false });
    expect(toggle().props.value).toBe(false);
    expect(toggle().props.disabled).toBe(false);
    await renderSettings({ ...active, status: "onboarding", canPause: false, inService: false });
    expect(toggle().props.disabled).toBe(true);
  });

  it("切り替えには名前だけを出し、説明は「くわしく」からヘルプへ（設計判断 256）", async () => {
    const openHelp = jest.fn();
    await render(
      <HelpContext.Provider value={openHelp}>
        <SettingsView
          data={active}
          onUpdate={jest.fn()}
          onOpenPage={jest.fn()}
          onOpenProfile={jest.fn()}
          onSignOut={jest.fn()}
          onSignOutEverywhere={jest.fn()}
          onDelete={jest.fn()}
          onRecordChoice={jest.fn(async () => undefined)}
          onChangeEmail={jest.fn()}
        />
      </HelpContext.Provider>,
    );
    expect(screen.queryByText(/お知らせします/)).toBeNull();
    await fireEvent.press(
      screen.getByRole("link", { name: "通知とお相手探しの設定について、くわしく" }),
    );
    expect(openHelp).toHaveBeenCalledWith("settings");
    await fireEvent.press(
      screen.getByRole("link", { name: `${RESEARCH_TEXT.settingLabel}について、くわしく` }),
    );
    expect(openHelp).toHaveBeenLastCalledWith("research");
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

  it("運営が AIとの会話を使えるようにしている間だけ、お相手があなたのAIと話せるかを切り替えられる（設計判断 190）", async () => {
    const toggle = () => screen.getByRole("switch", { name: AI_CHAT_TEXT.settingLabel });
    // 運営が止めている間は出さない
    await renderSettings(active);
    expect(screen.queryByText(AI_CHAT_TEXT.settingLabel)).toBeNull();

    const { onUpdate } = await renderSettings({ ...active, aiChatEnabled: true });
    expect(toggle().props.value).toBe(true);
    await fireEvent(toggle(), "valueChange", false);
    expect(onUpdate).toHaveBeenCalledWith({ aiChatOpen: false });
    expect(toggle().props.value).toBe(false);
  });

  it("AIとの会話の切り替えを保存できなければ元に戻し、その節に理由を出す", async () => {
    const onUpdate = jest.fn(async () => {
      throw new ApiError("rate_limited", "回数が多すぎます。しばらくしてからお試しください。", 429);
    });
    await renderSettings({ ...active, aiChatEnabled: true, aiChatOpen: false }, { onUpdate });
    const toggle = () => screen.getByRole("switch", { name: AI_CHAT_TEXT.settingLabel });
    await fireEvent(toggle(), "valueChange", true);
    expect(onUpdate).toHaveBeenCalledWith({ aiChatOpen: true });
    expect(toggle().props.value).toBe(false);
    expect(screen.getAllByText("回数が多すぎます。しばらくしてからお試しください。")).toHaveLength(
      1,
    );
  });

  it.each([
    ["登録の途中", { canPause: false }],
    ["利用停止", { canPause: false, blocked: true, status: "banned" as const }],
  ])("%sの人には、AIとの会話の切り替えを出さない", async (_label, overrides) => {
    await renderSettings({ ...active, aiChatEnabled: true, ...overrides });
    expect(screen.queryByText(AI_CHAT_TEXT.settingLabel)).toBeNull();
  });

  it("研究・分析への協力を切り替えると保存する（設計判断 147）", async () => {
    const { onUpdate } = await renderSettings(active);
    const toggle = () => screen.getByRole("switch", { name: RESEARCH_TEXT.settingLabel });
    expect(toggle().props.value).toBe(true);
    await fireEvent(toggle(), "valueChange", false);
    expect(onUpdate).toHaveBeenCalledWith({ researchParticipation: false });
    expect(toggle().props.value).toBe(false);
  });

  it("研究・分析への協力を保存できなければ元に戻し、その節に理由を出す", async () => {
    const onUpdate = jest.fn(async () => {
      throw new ApiError("rate_limited", "回数が多すぎます。しばらくしてからお試しください。", 429);
    });
    await renderSettings(active, { onUpdate });
    await fireEvent(
      screen.getByRole("switch", { name: RESEARCH_TEXT.settingLabel }),
      "valueChange",
      false,
    );
    expect(screen.getByRole("switch", { name: RESEARCH_TEXT.settingLabel }).props.value).toBe(true);
    expect(screen.getAllByText("回数が多すぎます。しばらくしてからお試しください。")).toHaveLength(
      1,
    );
  });

  it("ブロック・非表示にした人の画面を開ける（設計判断 182）。登録の途中と利用できない人には出さない", async () => {
    const { onOpenBlocks } = await renderSettings(active);
    await fireEvent.press(screen.getByRole("link", { name: BLOCK_LIST_TEXT.title }));
    expect(onOpenBlocks).toHaveBeenCalled();

    await renderSettings({ ...active, status: "onboarding", canPause: false, inService: false });
    expect(screen.queryByRole("link", { name: BLOCK_LIST_TEXT.title })).toBeNull();
    await renderSettings({ ...active, status: "banned", canPause: false, blocked: true });
    expect(screen.queryByRole("link", { name: BLOCK_LIST_TEXT.title })).toBeNull();
  });

  it("知り合いを避けるの画面を開ける（設計判断 207）。登録の途中や待機中でも出し、利用できない人には出さない", async () => {
    const { onOpenAcquaintances } = await renderSettings(active);
    await fireEvent.press(screen.getByRole("link", { name: ACQUAINTANCE_TEXT.title }));
    expect(onOpenAcquaintances).toHaveBeenCalled();

    await renderSettings({ ...active, status: "onboarding", canPause: false, inService: false });
    expect(screen.getByRole("link", { name: ACQUAINTANCE_TEXT.title })).toBeTruthy();
    await renderSettings({ ...active, status: "waitlisted", canPause: false, inService: false });
    expect(screen.getByRole("link", { name: ACQUAINTANCE_TEXT.title })).toBeTruthy();
    await renderSettings({ ...active, status: "banned", canPause: false, blocked: true });
    expect(screen.queryByRole("link", { name: ACQUAINTANCE_TEXT.title })).toBeNull();
    await renderSettings(active, { onOpenAcquaintances: null });
    expect(screen.queryByRole("link", { name: ACQUAINTANCE_TEXT.title })).toBeNull();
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

  it("すべての端末からログアウトする。できなかったら知らせる（設計判断 238）", async () => {
    const { onSignOutEverywhere } = await renderSettings(active);
    onSignOutEverywhere.mockResolvedValueOnce(false);
    await fireEvent.press(screen.getByText(SIGN_OUT_ALL_TEXT.submit));
    expect(onSignOutEverywhere).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SIGN_OUT_ALL_TEXT.failed)).toBeTruthy();
    await fireEvent.press(screen.getByText(SIGN_OUT_ALL_TEXT.submit));
    expect(screen.queryByText(SIGN_OUT_ALL_TEXT.failed)).toBeNull();
  });

  it("ログインから時間がたっていたら、メールアドレスの変更の前にログインし直してもらう（設計判断 238）", async () => {
    const { onSignOut } = await renderSettings(active, {
      onChangeEmail: jest.fn(async () => "relogin" as const),
    });
    await fireEvent.press(screen.getByText("メールアドレスを変更する"));
    await fireEvent.changeText(
      screen.getByLabelText(EMAIL_CHANGE_TEXT.label),
      "yuta.new@example.com",
    );
    await fireEvent.press(screen.getByText(EMAIL_CHANGE_TEXT.submit));
    expect(screen.getByText(EMAIL_CHANGE_TEXT.relogin)).toBeTruthy();
    await fireEvent.press(screen.getByText(EMAIL_CHANGE_TEXT.reloginSubmit));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("退会は、元に戻せないことを確かめてからでないと押せない", async () => {
    const { onDelete, onRecordChoice } = await renderSettings(active);
    await chooseWithdraw();
    // 退会の手前の画面で選ばれたものを数える（設計判断 125）
    expect(onRecordChoice).toHaveBeenCalledWith("withdraw");
    expect(
      screen.getByText(
        "プロフィール・質問票・あなたのAI・写真を削除し、ログインできなくなります。",
      ),
    ).toBeTruthy();

    await fireEvent.press(screen.getByText("退会する"));
    expect(onDelete).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("checkbox", { name: "元に戻せないことを理解しました" }));
    await fireEvent.press(screen.getByText("退会する"));
    expect(onDelete).toHaveBeenCalledTimes(1);
    // 理由は任意（選ばなくても退会できる）
    expect(onDelete).toHaveBeenCalledWith([], "");
  });

  it("退会の理由と一言を選んで書くと、一緒に渡す（設計判断 94）", async () => {
    const { onDelete } = await renderSettings(active);
    await chooseWithdraw();
    await fireEvent.press(screen.getByRole("checkbox", { name: "料金が合わない" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: "その他" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: "その他" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: "ほかでお相手が見つかった" }));
    await fireEvent.changeText(screen.getByLabelText("ひとこと（任意。500文字まで）"), "高かった");
    await fireEvent.press(screen.getByRole("checkbox", { name: "元に戻せないことを理解しました" }));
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
    await chooseWithdraw();
    await fireEvent.press(screen.getByRole("checkbox", { name: "元に戻せないことを理解しました" }));
    await fireEvent.press(screen.getByText("退会する"));
    expect(screen.getByText(/退会できませんでした/)).toBeTruthy();
  });

  it("退会の手前の画面：3つを同じ形で並べ、有料会員でない人には「有料会員だけやめる」を出さない（設計判断 125）", async () => {
    await renderSettings(active);
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    expect(screen.getByText(WITHDRAWAL_CHOICE_TEXT.title)).toBeTruthy();
    expect(screen.getByRole("button", { name: "お相手探しをお休みする" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "退会する" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "有料会員だけやめる" })).toBeNull();
    // 「やめる」で閉じる
    await fireEvent.press(screen.getByText(WITHDRAWAL_CHOICE_TEXT.cancel));
    expect(screen.queryByText(WITHDRAWAL_CHOICE_TEXT.title)).toBeNull();
  });

  it("退会の手前の画面：お休みを選ぶとお休みにして数え、次はお休みを出さない", async () => {
    const { onUpdate, onRecordChoice } = await renderSettings(active);
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    await fireEvent.press(screen.getByRole("button", { name: "お相手探しをお休みする" }));
    expect(onUpdate).toHaveBeenCalledWith({ agentPaused: true });
    expect(onRecordChoice).toHaveBeenCalledWith("pause");
    expect(screen.getByText(WITHDRAWAL_CHOICE_TEXT.paused)).toBeTruthy();
    expect(screen.getByText("一時停止中")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "お相手探しをお休みする" }).props.value).toBe(true);

    // お休み中で有料会員でもなければ、ほかに選べるものがないので、選ぶ画面を出さずに確認へ進む
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    expect(screen.queryByText(WITHDRAWAL_CHOICE_TEXT.title)).toBeNull();
    expect(
      screen.getByText(
        "プロフィール・質問票・あなたのAI・写真を削除し、ログインできなくなります。",
      ),
    ).toBeTruthy();
  });

  it("退会の手前の画面：お休みにできなければ理由を出し、数えない", async () => {
    const onUpdate = jest.fn(async () => {
      throw new ApiError("rate_limited", "回数が多すぎます。しばらくしてからお試しください。", 429);
    });
    const { onRecordChoice } = await renderSettings(active, { onUpdate });
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    await fireEvent.press(screen.getByRole("button", { name: "お相手探しをお休みする" }));
    expect(screen.getAllByText("回数が多すぎます。しばらくしてからお試しください。")).toHaveLength(
      1,
    );
    expect(onRecordChoice).not.toHaveBeenCalled();
    expect(screen.getByText(WITHDRAWAL_CHOICE_TEXT.title)).toBeTruthy();
  });

  it("退会の手前の画面：Web で申し込んだ有料会員には、Web で解約できることを文で案内する（開かない）", async () => {
    const { onRecordChoice, onOpenPage } = await renderSettings({
      ...active,
      membership: "stripe",
    });
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    await fireEvent.press(screen.getByRole("button", { name: "有料会員だけやめる" }));
    expect(onRecordChoice).toHaveBeenCalledWith("end_membership");
    expect(screen.getByText(WITHDRAWAL_CHOICE_TEXT.membership.stripeInApp)).toBeTruthy();
    // アプリから Web の支払いの画面は開かない（設計判断 70）
    expect(onOpenPage).not.toHaveBeenCalled();
  });

  it("退会の手前の画面：Google Play で申し込んだ有料会員は、Google Play の定期購入の画面を開く", async () => {
    const onManageSubscription = jest.fn();
    const { onRecordChoice } = await renderSettings(
      { ...active, membership: "google_play" },
      { onManageSubscription },
    );
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    await fireEvent.press(screen.getByRole("button", { name: "有料会員だけやめる" }));
    expect(onManageSubscription).toHaveBeenCalledTimes(1);
    expect(onRecordChoice).toHaveBeenCalledWith("end_membership");
    expect(screen.getByText(WITHDRAWAL_CHOICE_TEXT.membership.googlePlay)).toBeTruthy();
  });

  it("3・6・12か月のプランの期間の途中なら、退会の確認に返金の目安を出し、お問い合わせを開ける", async () => {
    const refund = {
      title: "12か月プランの期間の途中で退会するときの返金",
      text: "今日退会すると、返金の目安は 16,800円 です。",
    };
    const { onOpenPage } = await renderSettings({ ...active, membership: "google_play", refund });
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    // 選ぶ画面にはまだ出さない（退会するを選んでから）
    expect(screen.queryByText(refund.title)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "退会する" }));
    expect(screen.getByText(refund.title)).toBeTruthy();
    expect(screen.getByText(refund.text)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "お問い合わせフォームを開く" }));
    expect(onOpenPage).toHaveBeenCalledWith(PATHS.contact);
  });

  it("登録の途中で有料会員でもなければ、選ぶ画面を出さずに確認へ進む（手順を増やさない）", async () => {
    const { onRecordChoice } = await renderSettings({
      ...active,
      status: "onboarding",
      canPause: false,
      inService: false,
    });
    await fireEvent.press(screen.getByText("退会の手続きへ"));
    expect(screen.queryByText(WITHDRAWAL_CHOICE_TEXT.title)).toBeNull();
    expect(
      screen.getByText(
        "プロフィール・質問票・あなたのAI・写真を削除し、ログインできなくなります。",
      ),
    ).toBeTruthy();
    expect(onRecordChoice).not.toHaveBeenCalled();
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

  it("メールアドレスのない人（LINE・X などのログイン）には、変更の代わりに登録への入口を出す（設計判断 211）", async () => {
    const { onRegisterEmail } = await renderSettings({ ...active, email: null });
    expect(screen.getByText("未登録")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "メールアドレスを変更する" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "メールアドレスの登録へ" }));
    expect(onRegisterEmail).toHaveBeenCalled();
  });
});
