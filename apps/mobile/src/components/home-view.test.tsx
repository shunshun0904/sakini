import { fireEvent, render, screen } from "@testing-library/react-native";
import {
  AI_CHAT_TALKERS_TEXT,
  ALREADY_REGISTERED_TEXT,
  AUTO_MATCHING_TEXT,
  CONVERSATION_COUNT_TEXT,
  DAILY_QUESTION_TEXT,
  HOME_LIKED_TEXT,
  HOME_MATCHING_TEXT,
  NO_CANDIDATES_TEXT,
  PATHS,
  PENDING_LIMIT_TEXT,
  QUESTIONNAIRE_REVIEW_TEXT,
  findQuestion,
} from "@sakini/shared";
import type { HomeData } from "@/lib/home";
import { HomeView } from "./home-view";

const base: HomeData = {
  greeting: "こんばんは",
  name: "ゆうた",
  step: { kind: "home" },
  phase: "beta",
  paused: false,
  autoMatching: true,
  summary: { awaitingYou: 2, talking: false, liked: 0, newMatches: 1, talks: 3, unread: 4 },
  suggestReview: false,
  pendingLimit: 5,
  conversations: 12,
  aiChatTalkers: 3,
  avatar: null,
  waiting: null,
  noCandidates: null,
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderHome(data: HomeData) {
  const onOpenPage = jest.fn();
  const onOpenProposals = jest.fn();
  const onOpenMessages = jest.fn();
  const onOpenSettings = jest.fn();
  const onContinue = jest.fn();
  const onReviewQuestionnaire = jest.fn();
  const onOpenFeedback = jest.fn();
  const onOpenAgent = jest.fn();
  const onSaveAnswer = jest.fn(async () => ({ ok: true as const }));
  const onSignOut = jest.fn();
  await render(
    <HomeView
      data={data}
      onOpenPage={onOpenPage}
      onOpenProposals={onOpenProposals}
      onOpenMessages={onOpenMessages}
      onOpenSettings={onOpenSettings}
      onContinue={onContinue}
      onReviewQuestionnaire={onReviewQuestionnaire}
      onOpenFeedback={onOpenFeedback}
      onOpenAgent={onOpenAgent}
      onSaveAnswer={onSaveAnswer}
      onSignOut={onSignOut}
    />,
  );
  return {
    onOpenPage,
    onOpenProposals,
    onOpenMessages,
    onOpenSettings,
    onContinue,
    onReviewQuestionnaire,
    onOpenFeedback,
    onOpenAgent,
    onSaveAnswer,
    onSignOut,
  };
}

describe("HomeView", () => {
  it("お相手を待つ日は、あなたのAIのひとことと今日の1問を出す（設計判断 241）", async () => {
    const question = findQuestion("daily_pet");
    if (!question) throw new Error("質問がない");
    const { onSaveAnswer } = await renderHome({
      ...base,
      waiting: { word: "今夜も、お相手を探してきますね。", question: { kind: "ask", question } },
    });
    expect(
      screen.getByLabelText("あなたのAIのひとこと：今夜も、お相手を探してきますね。"),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText("猫派"));
    await fireEvent.press(screen.getByText(DAILY_QUESTION_TEXT.submit));
    expect(onSaveAnswer).toHaveBeenCalledWith("daily_pet", "cat");
  });

  it("本人らしさの評価が低い人には、質問票の見直しを勧め、その設問の段から開く", async () => {
    const { onReviewQuestionnaire, onOpenPage } = await renderHome({
      ...base,
      suggestReview: true,
    });
    expect(screen.getByText(QUESTIONNAIRE_REVIEW_TEXT.title)).toBeTruthy();
    await fireEvent.press(screen.getByText("会話スタイルを見直す"));
    expect(onReviewQuestionnaire).toHaveBeenLastCalledWith("tone");
    await fireEvent.press(screen.getByText("自己紹介を見直す"));
    expect(onReviewQuestionnaire).toHaveBeenLastCalledWith("self_intro");
    // アプリの質問票の画面で直す（Web は開かない）
    expect(onOpenPage).not.toHaveBeenCalled();
  });

  it("登録が済んでいれば、ご意見を送る画面を開ける", async () => {
    const { onOpenFeedback } = await renderHome(base);
    await fireEvent.press(screen.getByText("ご意見を送る"));
    expect(onOpenFeedback).toHaveBeenCalledTimes(1);
  });

  it("いいねして返事を待っている人がいれば、その数を出す（設計判断 244）", async () => {
    await renderHome(base);
    expect(screen.queryByText(HOME_LIKED_TEXT.label)).toBeNull();
    await renderHome({ ...base, summary: { ...base.summary!, liked: 7 } });
    expect(screen.getByText(HOME_LIKED_TEXT.label)).toBeTruthy();
    expect(screen.getByText("7人")).toBeTruthy();
  });

  it("条件に合う方と全員組み終えたら、理由と条件を広げる案内を出し、その設問を開く（設計判断 245）", async () => {
    const { onReviewQuestionnaire } = await renderHome({
      ...base,
      summary: { ...base.summary!, awaitingYou: 0 },
      noCandidates: [{ label: "お相手の年齢を広げる", step: "partner_age_range" }],
    });
    expect(screen.getByText(NO_CANDIDATES_TEXT.headline)).toBeTruthy();
    expect(screen.getByText(NO_CANDIDATES_TEXT.title(12))).toBeTruthy();
    expect(screen.queryByText(HOME_MATCHING_TEXT.waitingTitle)).toBeNull();
    await fireEvent.press(screen.getByText("お相手の年齢を広げる"));
    expect(onReviewQuestionnaire).toHaveBeenCalledWith("partner_age_range");
  });

  it("勧めないときは出さない", async () => {
    await renderHome(base);
    expect(screen.queryByText(QUESTIONNAIRE_REVIEW_TEXT.title)).toBeNull();
  });

  it("登録が済んでいれば、あいさつと件数を出し、お相手とメッセージを開ける。Web は開かない", async () => {
    const { onOpenPage, onOpenProposals, onOpenMessages } = await renderHome(base);
    expect(screen.getByText("こんばんは、ゆうたさん")).toBeTruthy();
    expect(screen.getByText("AIが先に話しておきました")).toBeTruthy();
    expect(screen.getByText("2人")).toBeTruthy();
    expect(screen.getByText("未読 4件")).toBeTruthy();
    // これまでにあなたのAIが話したお相手の人数（設計判断 126）
    expect(screen.getByText(CONVERSATION_COUNT_TEXT.label)).toBeTruthy();
    expect(screen.getByText("12人")).toBeTruthy();
    await fireEvent.press(screen.getByText("お相手を見る"));
    expect(onOpenProposals).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("メッセージを見る"));
    expect(onOpenMessages).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/準備中/)).toBeNull();
    // ログイン後の Web は開かない（有料会員の申し込みへ進めてしまうため。設計判断 70）
    expect(screen.queryByText("Web で見る")).toBeNull();
    expect(onOpenPage).not.toHaveBeenCalled();
  });

  it("あなたのAIを作っていれば、見出しの横にアバターを出し、押すと、あなたのAIの画面を開く（設計判断 201）", async () => {
    const { onOpenAgent } = await renderHome({
      ...base,
      avatar: { seed: "u1", style: { tone: "casual" } },
    });
    await fireEvent.press(screen.getByRole("button", { name: "あなたのAIを見る" }));
    expect(onOpenAgent).toHaveBeenCalledTimes(1);
    expect(screen.getByText("あなたのAI")).toBeTruthy();
  });

  it("あなたのAIの話し方を読めないときは、アバターを出さない", async () => {
    await renderHome(base);
    expect(screen.queryByRole("button", { name: "あなたのAIを見る" })).toBeNull();
    // 見出しはそのまま
    expect(screen.getByRole("header", { name: "AIが先に話しておきました" })).toBeTruthy();
  });

  it("AIが話した人数を読めなかったときは、その行だけ出さない", async () => {
    await renderHome({ ...base, conversations: null });
    expect(screen.queryByText(CONVERSATION_COUNT_TEXT.label)).toBeNull();
    expect(screen.getByText("未読 4件")).toBeTruthy();
  });

  it("この1週間で、あなたのAIと話した人がいれば、その人数を出す（前向きな数だけ。設計判断 193）", async () => {
    await renderHome(base);
    expect(screen.getByText(AI_CHAT_TALKERS_TEXT.label)).toBeTruthy();
    expect(screen.getByText(AI_CHAT_TALKERS_TEXT.note)).toBeTruthy();
    expect(screen.getByText("3人")).toBeTruthy();
  });

  it("AIと話した人が0人のとき・読めなかったときは、その行を出さない", async () => {
    await renderHome({ ...base, aiChatTalkers: 0 });
    expect(screen.queryByText(AI_CHAT_TALKERS_TEXT.label)).toBeNull();
    await renderHome({ ...base, aiChatTalkers: null });
    expect(screen.queryByText(AI_CHAT_TALKERS_TEXT.label)).toBeNull();
    expect(screen.getByText(CONVERSATION_COUNT_TEXT.label)).toBeTruthy();
  });

  it("アプリにある登録の手続きは、「続ける」でその画面を開く", async () => {
    const { onContinue } = await renderHome({
      ...base,
      name: null,
      summary: null,
      step: {
        kind: "continue",
        path: PATHS.age,
        screen: "/onboarding/age",
        title: "年齢確認",
        description: "本人確認書類と、指定のポーズの自撮りを提出してください。",
      },
    });
    expect(screen.getByText("登録の続きをお願いします")).toBeTruthy();
    expect(screen.getByText("年齢確認")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "続ける" }));
    expect(onContinue).toHaveBeenCalledWith("/onboarding/age");
    expect(screen.queryByText(/同じメールアドレスでログインして続けてください/)).toBeNull();
  });

  it("アプリにまだない手続きは、次の手続きを出し、ブラウザで続けるよう案内する", async () => {
    await renderHome({
      ...base,
      name: null,
      summary: null,
      step: {
        kind: "continue_on_web",
        path: PATHS.profile,
        title: "プロフィール質問票",
        description: "あなたのAIを作るための質問に答えてください。",
      },
    });
    expect(screen.getByText("登録の続きをお願いします")).toBeTruthy();
    expect(screen.getByText("プロフィール質問票")).toBeTruthy();
    // 名前を登録する前は、あいさつだけ（「あなたさん」にしない）
    expect(screen.getByText("こんばんは")).toBeTruthy();
    expect(screen.getByText(/同じメールアドレスでログインして続けてください/)).toBeTruthy();
    expect(screen.queryByText("Web で続ける")).toBeNull();
  });

  it("事前登録の間は件数を出さず、β版から始まることを知らせる", async () => {
    await renderHome({
      ...base,
      phase: "prelaunch",
      summary: { ...base.summary!, awaitingYou: 0 },
    });
    expect(screen.getByText("事前登録ありがとうございます")).toBeTruthy();
    expect(screen.getByText("β版の公開から、あなたのAIがお相手と話し始めます")).toBeTruthy();
    expect(screen.queryByText("AIマッチング")).toBeNull();
  });

  it("お休み中なら、そのことを知らせる", async () => {
    await renderHome({ ...base, paused: true });
    expect(screen.getByText("お相手探しはお休み中です")).toBeTruthy();
  });

  it("年齢確認の審査中は、メールで知らせることを伝える", async () => {
    await renderHome({ ...base, summary: null, step: { kind: "reviewing" } });
    expect(screen.getByText("年齢確認を審査しています")).toBeTruthy();
    expect(screen.getByText("もう少しで始まります")).toBeTruthy();
  });

  it("設定を押すと、設定を開く（ログアウトは設定の中）", async () => {
    const { onOpenSettings } = await renderHome(base);
    expect(screen.queryByText("ログアウト")).toBeNull();
    await fireEvent.press(screen.getByText("設定"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("利用できない人には、お問い合わせ（アプリ用の表示）とログアウトだけを出す", async () => {
    const { onOpenPage, onOpenSettings, onSignOut } = await renderHome({
      ...base,
      summary: null,
      step: { kind: "unavailable" },
    });
    expect(screen.getByText("現在、このアカウントはご利用いただけません")).toBeTruthy();
    expect(screen.queryByText("設定")).toBeNull();
    await fireEvent.press(screen.getByText("お問い合わせ"));
    expect(onOpenPage).toHaveBeenCalledWith(PATHS.contact);
    await fireEvent.press(screen.getByText("ログアウト"));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).not.toHaveBeenCalled();
  });

  it("同じメールの受信箱で、すでに登録されている人には、ログアウトとお問い合わせだけを出す（設計判断 185）", async () => {
    const { onOpenPage, onOpenSettings, onSignOut } = await renderHome({
      ...base,
      summary: null,
      step: { kind: "alreadyRegistered" },
    });
    expect(screen.getAllByText(ALREADY_REGISTERED_TEXT.title).length).toBeGreaterThan(0);
    expect(screen.getByText(ALREADY_REGISTERED_TEXT.body)).toBeTruthy();
    expect(screen.queryByText("設定")).toBeNull();
    await fireEvent.press(screen.getByText("お問い合わせ"));
    expect(onOpenPage).toHaveBeenCalledWith(PATHS.contact);
    await fireEvent.press(screen.getByText(ALREADY_REGISTERED_TEXT.signOut));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).not.toHaveBeenCalled();
  });

  it("返事待ちが上限に達したら、毎晩のAIの会話を止めていることを案内する（設計判断 124）", async () => {
    await renderHome({ ...base, summary: { ...base.summary!, awaitingYou: 5 } });
    expect(screen.getByText(PENDING_LIMIT_TEXT.title)).toBeTruthy();
    expect(screen.getByText(PENDING_LIMIT_TEXT.body(5))).toBeTruthy();
  });

  it("返事待ちが上限より少なければ、案内しない", async () => {
    await renderHome(base);
    expect(screen.queryByText(PENDING_LIMIT_TEXT.title)).toBeNull();
  });

  describe("AIどうしの数晩の会話（設計判断 197）", () => {
    it("返事を待っているお相手と、AIどうしが話している途中なら、そう出す", async () => {
      await renderHome({ ...base, summary: { ...base.summary!, talking: true } });
      expect(screen.getByText("AIがお相手と話しています")).toBeTruthy();
    });

    it("返事を待っているお相手がいなければ、今夜もAIが選ぶことと、待つ間の光の玉を出す", async () => {
      await renderHome({ ...base, summary: { ...base.summary!, awaitingYou: 0 } });
      expect(screen.getByText("今夜もAIがお相手を選びます")).toBeTruthy();
      expect(screen.getByText(HOME_MATCHING_TEXT.waitingTitle)).toBeTruthy();
      expect(screen.getByText(HOME_MATCHING_TEXT.waitingBody)).toBeTruthy();
      expect(screen.queryByText(AUTO_MATCHING_TEXT.homeTitle)).toBeNull();
    });

    it("毎晩の自動のAIマッチングを止めていれば、そのことと、設定から始められることを出す（光の玉は出さない）", async () => {
      await renderHome({
        ...base,
        autoMatching: false,
        summary: { ...base.summary!, awaitingYou: 0 },
      });
      expect(screen.getByText("さがすで、お相手を選べます")).toBeTruthy();
      expect(screen.getByText(AUTO_MATCHING_TEXT.homeTitle)).toBeTruthy();
      expect(screen.getByText(/設定から、また始められます。/)).toBeTruthy();
      expect(screen.queryByText(HOME_MATCHING_TEXT.waitingTitle)).toBeNull();
    });

    it("自分で止めているときは、返事待ちの上限の案内ではなく、止めていることを出す", async () => {
      await renderHome({
        ...base,
        autoMatching: false,
        summary: { ...base.summary!, awaitingYou: 5 },
      });
      expect(screen.getByText(AUTO_MATCHING_TEXT.homeTitle)).toBeTruthy();
      expect(screen.queryByText(PENDING_LIMIT_TEXT.title)).toBeNull();
      // 返事を待っているお相手がいれば、見出しはそちら
      expect(screen.getByText("AIが先に話しておきました")).toBeTruthy();
    });

    it("お休み中・事前登録の間は、自動を止めている案内を出さない", async () => {
      await renderHome({ ...base, autoMatching: false, paused: true });
      expect(screen.getByText("お相手探しはお休み中です")).toBeTruthy();
      expect(screen.queryByText(AUTO_MATCHING_TEXT.homeTitle)).toBeNull();

      await renderHome({
        ...base,
        autoMatching: false,
        phase: "prelaunch",
        summary: { ...base.summary!, awaitingYou: 0 },
      });
      expect(screen.getByText("事前登録ありがとうございます")).toBeTruthy();
      expect(screen.queryByText(AUTO_MATCHING_TEXT.homeTitle)).toBeNull();
    });
  });
});
