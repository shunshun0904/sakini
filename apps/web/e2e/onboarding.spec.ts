import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  AGENT_ACTION_TEXT,
  AGENT_BIRTH_TEXT,
  ALL_AGREEMENTS,
  BACKDROPS,
  BACKDROP_BUBBLES,
  BACKDROP_NOTE,
  ID_DOCUMENT_TEXT,
  MEANINGLESS_ANSWER_TEXT,
  PERSONA_TEXT_FOLD,
  PERSON_NAME_TEXT,
  PREFECTURE_CODES,
  QUESTIONNAIRE_INTRO,
  QUESTION_FLOW,
  TERMS_VERSION,
  selfiePoseOf,
} from "@sakini/shared";
import {
  adminClient,
  choose,
  completeOperatorMfa,
  ensureOperator,
  extractLoginCode,
  fillAgeName,
  findUserId,
  loginAsOperator,
  loginWithEmail,
  resetOperator,
  uniqueEmail,
  waitForMail,
} from "./helpers";

const OPERATOR_EMAIL = "ops-e2e@example.com";

/** 提供エリアを DB に直接設定する（初期値は全国） */
async function setServiceArea(codes: readonly string[]) {
  const { error } = await adminClient()
    .from("service_settings")
    .update({ value: [...codes] })
    .eq("key", "service_area_prefectures");
  if (error) throw error;
}

async function consentAndArea(page: Page, prefectureLabel: string) {
  await expect(page).toHaveURL(/\/onboarding\/consent$/);
  // LLM事業者への送信は、プライバシーポリシーの項目に含めて同意を取る（設計判断 168）
  await expect(page.getByRole("checkbox", { name: /米国のLLM事業者への送信を含む/ })).toBeVisible();
  for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
  await page.getByRole("button", { name: "同意して次へ" }).click();

  await expect(page).toHaveURL(/\/onboarding\/area$/);
  await page.getByLabel("都道府県").selectOption({ label: prefectureLabel });
  await page.getByRole("button", { name: "次へ" }).click();
}

/** 1つ選ぶ設問：選ぶと次の設問へ進む（設計判断 136） */
async function pick(page: Page, legend: RegExp, label: string) {
  const group = page.getByRole("group", { name: legend });
  await group.getByLabel(label, { exact: true }).click();
  await expect(group).toHaveCount(0);
}

/** 初めての質問票は1問ずつ進む（設計判断 136）。選ぶ設問は選ぶと次へ進み、ほかは「次へ」 */
async function fillQuestionnaire(page: Page) {
  const next = async () => {
    await page.getByRole("button", { name: "次へ", exact: true }).click();
  };

  // 1. 基本情報
  await expect(page.getByText(`基本情報・1 / ${QUESTION_FLOW.length}`)).toBeVisible();
  await expect(page.getByText(`あと${QUESTION_FLOW.length - 1}問`)).toBeVisible();
  // 記号だけ・同じ文字のくり返しなど、意味のない答えはやわらかい文言で書き直してもらう（設計判断 163）
  await page.getByLabel(/^ニックネーム/).fill("★★★");
  await next();
  await expect(page.getByText(MEANINGLESS_ANSWER_TEXT)).toBeVisible();
  await expect(page.getByText(`基本情報・1 / ${QUESTION_FLOW.length}`)).toBeVisible();
  await page.getByLabel(/^ニックネーム/).fill("ひより");
  await next();
  // 答えると、あなたのAIがひとこと返す
  await expect(
    page.getByText("ひよりさん、よろしくお願いします。あなたの代わりに話すAIです。"),
  ).toBeVisible();
  await pick(page, /^あなたの性別/, "女性");
  await pick(page, /^お相手に希望する性別/, "男性");
  // 希望する性別を答えると、背景にシャボン玉の写真（架空の人物）を浮かべ、そのことを書く（設計判断 173）
  await expect(page.getByText(BACKDROP_NOTE)).toBeVisible();
  await expect(page.locator("[data-question-backdrop]")).toHaveCount(1);
  await expect(page.locator("[data-question-backdrop] [data-bubble-photo]")).toHaveCount(
    Math.min(BACKDROP_BUBBLES, BACKDROPS.male.length),
  );
  // 写真の上の文字には地の色のふちを付け、塗りのボタンの中には付けない（設計判断 162）
  await expect(
    page.getByRole("heading", { level: 1, name: "プロフィール質問票", exact: true }),
  ).not.toHaveCSS("text-shadow", "none");
  await expect(page.getByRole("button", { name: "次へ", exact: true })).toHaveCSS(
    "text-shadow",
    "none",
  );
  await pick(page, /^お仕事/, "会社員");
  // 1問ごとに保存するので、閉じても答えたところの次から始まる
  await page.reload();
  await expect(page.getByRole("group", { name: /^結婚歴/ })).toBeVisible();
  await pick(page, /^結婚歴/, "未婚");
  await pick(page, /^お子さま/, "いない");
  await pick(page, /^たばこ/, "吸わない");
  await pick(page, /^お酒/, "ときどき飲む");
  await pick(page, /^お休みの日/, "土日");
  await choose(page, /^趣味・好きなこと/, "旅行");
  await choose(page, /^趣味・好きなこと/, "グルメ・カフェ");
  await next();
  await expect(page.getByText("旅行、グルメ・カフェですね。話のきっかけにします。")).toBeVisible();
  // 自己紹介は、それまでの答えから下書きを作れる
  await page.getByRole("button", { name: "答えから下書きを作る" }).click();
  await expect(page.getByLabel(/^自己紹介/)).toHaveValue(
    "会社員として働いています。お休みは土日です。旅行、グルメ・カフェが好きです。お酒はときどき飲みます。よろしくお願いします。",
  );
  await page
    .getByLabel(/^自己紹介/)
    .fill("都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。");
  await next();

  // 2. 希望条件（段を答え終えるたびに、あなたのAIが励ます。設計判断 161）
  await expect(page.getByText(/^希望条件・/)).toBeVisible();
  await expect(
    page.getByText("基本情報はここまでです。ありがとうございます！次は、お相手への希望です。"),
  ).toBeVisible();
  await page.getByLabel("お相手の年齢（下限）").selectOption("28");
  await page.getByLabel("お相手の年齢（上限）").selectOption("40");
  await next();
  // お相手の居住地：住んでいる東京都と、となりの都道府県を選んだ状態から始まり、まとめて切り替えられる
  const partnerArea = page.getByRole("group", { name: /^お相手の居住地/ });
  await expect(partnerArea.getByRole("button", { name: "となりまで" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(partnerArea.getByText("5都道府県", { exact: true })).toBeVisible();
  await expect(partnerArea.getByLabel("山梨県", { exact: true })).toBeChecked();
  await partnerArea.getByRole("button", { name: "関東まで" }).click();
  await expect(partnerArea.getByText("7都道府県", { exact: true })).toBeVisible();
  await partnerArea.getByRole("button", { name: "全国" }).click();
  await expect(partnerArea.getByText("47都道府県", { exact: true })).toBeVisible();
  await partnerArea.getByRole("button", { name: "東京都だけ" }).click();
  await expect(partnerArea.getByText("1都道府県", { exact: true })).toBeVisible();
  await choose(page, /^お相手の居住地/, "神奈川県");
  await expect(partnerArea.getByText("2都道府県", { exact: true })).toBeVisible();
  await next();
  await pick(page, /^お相手のたばこ/, "気にしない");
  await pick(page, /^将来、子どもは欲しいですか/, "欲しい");
  await pick(page, /^子どもについての考えが違う相手/, "相手次第");
  await pick(page, /^結婚についての考え/, "2〜3年以内に結婚したい");
  // 任意の設問は空のまま進める
  await expect(page.getByLabel(/^その他、譲れない条件/)).toBeVisible();
  await next();
  await expect(page.getByText("半分を過ぎました！次は、あなたの価値観です。")).toBeVisible();

  // 希望条件を答え終えると、条件に合う人数を聞く（10人以上のときだけ画面に出す）
  const counted = await page.request.get("/api/questionnaire/matching-count");
  expect(counted.status()).toBe(200);
  const { count } = (await counted.json()) as { count: number | null };
  expect(count === null || count >= 10).toBe(true);

  // 3. 価値観
  await choose(page, /^人生で大切にしていること/, "家族");
  await choose(page, /^人生で大切にしていること/, "仕事");
  await next();
  await pick(page, /^お金の使い方/, "バランスよく");
  await pick(page, /^休日の過ごし方/, "その日の気分で");
  await pick(page, /^お付き合いしている人との連絡/, "2〜3日に1回くらい");
  await pick(page, /^家事の分担/, "話し合って決めたい");
  await pick(page, /^仲良くなるペース/, "ふつう");
  await expect(page.getByLabel(/^大切にしている考えや、こだわり/)).toBeVisible();
  await next();
  await expect(page.getByText("残りは話し方の7問です。もうちょっとです！")).toBeVisible();

  // 4. 会話スタイル
  await pick(page, /^口調/, "丁寧語");
  await pick(page, /^メッセージの長さ/, "ふつう");
  await pick(page, /^絵文字/, "ときどき使う");
  await pick(page, /^冗談やユーモア/, "ほどほど");
  // 答え方は任意。選ばずに「次へ」で進め、選ばないときはふつう（設計判断 230）
  const strictness = page.getByRole("group", { name: /^あなたのAIの答え方/ });
  await expect(strictness).toBeVisible();
  await next();
  await expect(strictness).toHaveCount(0);
  await expect(page.getByRole("group", { name: /^話したい話題/ })).toBeVisible();
  await next();
  await expect(page.getByText("最後の質問です！")).toBeVisible();
  await page.getByRole("button", { name: "保存して写真へ" }).click();
}

test.describe("M1：登録から年齢確認の承認まで", () => {
  test.beforeAll(async () => {
    await ensureOperator(OPERATOR_EMAIL);
  });

  test("登録・同意・居住地・質問票・あなたのAIの確認・年齢確認を経て、承認後にホームへ入れる", async ({
    page,
    browser,
  }) => {
    const email = uniqueEmail("user");

    // トップ → ログイン（メールのリンク）
    await page.goto("/");
    await expect(page.getByText("18歳未満の方はご利用いただけません。").first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "じっくり派のための、AIマッチング" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "無料で登録する" }).click();
    await loginWithEmail(page, email);

    // 同意 → 居住地（東京都）
    await consentAndArea(page, "東京都");

    // 先に質問票（じっくり派への案内）。年齢確認は、あなたのAIができてから（設計判断 135）
    await expect(page).toHaveURL(/\/onboarding\/profile$/);
    await expect(
      page.getByRole("heading", { name: "じっくり派のための、AIマッチングです" }),
    ).toBeVisible();
    await expect(
      page.getByText(/文章を書くのは、ニックネームと自己紹介の2つだけです/),
    ).toBeVisible();
    // 1問ごとに自動で保存し、閉じても続きから始まることを伝える（設計判断 171）
    await expect(page.getByText(QUESTIONNAIRE_INTRO.resume)).toBeVisible();
    const userId = await findUserId(email);
    await fillQuestionnaire(page);

    // 答え終えたら、写真の画面の上でお礼を言う（設計判断 161）
    await expect(page.getByText(`${QUESTION_FLOW.length}問、おつかれさまでした！`)).toBeVisible();
    await expect(page.getByText("答えてくれて、ありがとうございました。")).toBeVisible();

    // プロフィール写真（男女とも任意。おすすめの枚数を案内する）
    await expect(page.getByRole("heading", { name: /^プロフィール写真/ })).toBeVisible();
    await expect(page.getByText("写真 0枚")).toBeVisible();
    await expect(page.getByRole("button", { name: "あなたのAIを作る" })).toBeEnabled();
    await page.locator('input[type="file"]').setInputFiles("e2e/fixtures/sample-photo.jpg");
    await expect(page.getByText("審査待ち", { exact: true })).toBeVisible();
    await expect(page.getByText("写真 1枚")).toBeVisible();
    await page.getByRole("button", { name: "あなたのAIを作る" }).click();

    // あなたのAIの確認（仮の会話エンジンでサンプル会話）
    await expect(page).toHaveURL(/\/onboarding\/agent$/);
    await page.getByRole("button", { name: "あなたのAIを作る" }).click();
    await expect(page.getByText("ひよりさんの代わりに話すAIです。")).toBeVisible();
    // できあがると、アバターとひとことのあいさつが出る（設計判断 201）
    await expect(page.getByText(AGENT_BIRTH_TEXT.born)).toBeVisible();
    await expect(page.getByRole("img", { name: AGENT_BIRTH_TEXT.avatarLabel })).toBeVisible();
    await expect(page.getByText(/あなたのAIのあいさつ：/)).toBeVisible();
    // 設定の文章は長いので、はじめは3行だけ。「続きを読む」で全部を開き、「閉じる」で戻す
    await page.getByRole("button", { name: PERSONA_TEXT_FOLD.more, expanded: false }).click();
    await page.getByRole("button", { name: PERSONA_TEXT_FOLD.less, expanded: true }).click();
    await expect(
      page.getByRole("button", { name: PERSONA_TEXT_FOLD.more, expanded: false }),
    ).toBeVisible();
    await expect(page.getByText("テスト相手：ミナト")).toBeVisible();
    await expect(page.getByText(/あなたのAIの判定：/)).toBeVisible();
    // 直すのは回答か、同じ回答のまま AI だけを作り直すのかを、名前と説明で分ける（設計判断 170）
    await expect(
      page.getByRole("link", { name: AGENT_ACTION_TEXT.editAnswers }),
    ).toHaveAccessibleDescription(AGENT_ACTION_TEXT.editAnswersNote);
    await expect(
      page.getByRole("button", { name: AGENT_ACTION_TEXT.regenerate }),
    ).toHaveAccessibleDescription(AGENT_ACTION_TEXT.regenerateNote);

    // サンプル会話を画像にしてシェア（ストーリーズ向け 1080×1920、投稿向け 1080×1350）
    await page.getByRole("button", { name: "画像にしてシェア" }).click();
    const shareDialog = page.getByRole("dialog", { name: "画像にしてシェア" });
    const preview = shareDialog.getByRole("img", { name: "シェアする画像のプレビュー" });
    const imageSize = () =>
      preview.evaluate((img: HTMLImageElement) => `${img.naturalWidth}x${img.naturalHeight}`);
    await expect.poll(imageSize).toBe("1080x1920");
    // 画像の中の招待コードは文字として読めないので、一緒に送る文に招待リンクが入ったことを確かめる
    await expect(shareDialog.getByText(/紹介した私にも特典があります/)).toBeVisible();
    await expect(shareDialog.getByText(/\/invite\/[A-HJ-NP-Z2-9]{8}/)).toBeVisible();
    const download = page.waitForEvent("download");
    await shareDialog.getByRole("link", { name: "画像を保存" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("sakini-my-ai-story.png");
    if (process.env.SCREENSHOTS_DIR) {
      await file.saveAs(`${process.env.SCREENSHOTS_DIR}/share-story.png`);
    }
    await shareDialog.getByRole("button", { name: "投稿向け（4:5）" }).click();
    await expect.poll(imageSize).toBe("1080x1350");
    await shareDialog.getByLabel(/ニックネーム（ひより）を載せる/).uncheck();
    if (process.env.SCREENSHOTS_DIR) {
      const postDownload = page.waitForEvent("download");
      await shareDialog.getByRole("link", { name: "画像を保存" }).click();
      await (await postDownload).saveAs(`${process.env.SCREENSHOTS_DIR}/share-post.png`);
    }
    await shareDialog.getByRole("button", { name: "閉じる" }).click();
    await expect(shareDialog).toHaveCount(0);

    // 次は年齢確認（登録の最後の手続き）だと伝える
    await expect(page.getByText(/次は、登録の最後の手続きの年齢確認です/)).toBeVisible();
    await page.getByRole("link", { name: "このAIで決めて、年齢確認へ" }).click();

    // 年齢確認（書類の画像と、指定のポーズの自撮りを本人フォルダへアップロードして申請）
    await expect(page).toHaveURL(/\/onboarding\/age$/);
    await expect(
      page.getByText(/あなたのAIができあがりました。登録は、これが最後の手続きです。/),
    ).toBeVisible();
    const { data: challenge } = await adminClient()
      .from("selfie_challenges")
      .select("pose")
      .eq("user_id", userId)
      .single();
    const pose = selfiePoseOf(challenge?.pose);
    expect(pose).not.toBeNull();
    await expect(page.getByRole("note", { name: "自撮りのポーズ" })).toContainText(
      pose?.label ?? "",
    );
    // 免許証は表面だけ。マイナ免許証の人はマイナンバーカードを選ぶ（設計判断 167）。
    // 外国のパスポートも使え、特別永住者証明書は在留カードと同じ選択肢（設計判断 184）
    await expect(page.getByText(ID_DOCUMENT_TEXT.help)).toBeVisible();
    await expect(
      page
        .getByRole("group", { name: /^書類の種類/ })
        .getByLabel("在留カード・特別永住者証明書", { exact: true }),
    ).toBeVisible();
    await choose(page, /^書類の種類/, "運転免許証");
    await expect(page.getByText(/表面の全体を撮影してください。裏面は要りません。/)).toBeVisible();
    // 書類のとおりのお名前（運営が書類と照らし合わせる。設計判断 188）
    await expect(page.getByText(PERSON_NAME_TEXT.help)).toBeVisible();
    const familyName = await fillAgeName(page, undefined, "Hiyori");
    await page.getByLabel(/^生年月日/).fill("1995-04-01");
    await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
    // 自撮りがないと提出できない
    await expect(page.getByRole("button", { name: "提出する" })).toBeDisabled();
    await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
    await page.getByRole("button", { name: "提出する" }).click();

    // 承認前はホームに入れず、審査中の画面になる（あなたのAIの準備はできている）
    await expect(page).toHaveURL(/\/onboarding\/age$/);
    await expect(page.getByRole("heading", { name: "年齢確認の審査中です" })).toBeVisible();
    await expect(page.getByText(/あなたのAIの準備はできています/)).toBeVisible();
    // 審査を待つ間に、友だちの招待とサンプル会話のシェアを勧める（設計判断 143）
    const waiting = page.getByRole("region", { name: "審査を待つ間に" });
    await expect(waiting.getByRole("region", { name: "友だちを招待" })).toBeVisible();
    await expect(
      waiting.getByRole("link", { name: "あなたのAIのサンプル会話をシェアする" }),
    ).toHaveAttribute("href", "/onboarding/agent#sample");
    await page.goto("/home");
    await expect(page).toHaveURL(/\/onboarding\/age$/);

    // 申請に使われなかった画像（途中で失敗した申請の分）も、審査が済んだら消える
    const { error: orphanError } = await adminClient()
      .storage.from("id-documents")
      .upload(`${userId}/unused.jpg`, readFileSync("e2e/fixtures/sample-id.jpg"), {
        contentType: "image/jpeg",
      });
    if (orphanError) throw orphanError;

    // 運営者が管理画面で、書類と自撮り（指定のポーズ）を見比べて承認する
    const operatorContext = await browser.newContext();
    const operator = await operatorContext.newPage();
    await loginAsOperator(operator);
    await operator.goto("/admin/age-verifications");
    const card = operator.locator("section", { hasText: userId });
    await expect(card.getByText("1995-04-01")).toBeVisible();
    await expect(card.getByText(familyName)).toBeVisible();
    await expect(card.getByText("Hiyori")).toBeVisible();
    await expect(card.getByRole("img", { name: "提出された書類" })).toBeVisible();
    await expect(card.getByRole("img", { name: "顔認証の自撮り" })).toBeVisible();
    await expect(card.getByText(`指定したポーズ：${pose?.mark} ${pose?.label}`)).toBeVisible();
    await card.getByRole("button", { name: "承認" }).click();
    await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
    await operatorContext.close();

    // 承認メールが届き、ホームに入れる
    await waitForMail(email, "年齢確認が完了しました");
    await page.goto("/onboarding");
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole("heading", { name: "今夜もAIがお相手を選びます" })).toBeVisible();
    // プロフィールの充実度：1枚目の写真は確認中なので、次は写真をあと2枚と勧める
    const completeness = page.getByRole("region", { name: "プロフィールの充実度" });
    await expect(completeness.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    await expect(completeness.getByText("写真を3枚以上（あと2枚）")).toBeVisible();
    await expect(page.getByText(/、ひよりさん$/)).toBeVisible();
    // 画面下のタブ
    await expect(page.getByRole("navigation", { name: "メイン" })).toBeVisible();

    // 審査が済んだ身分証と自撮りの画像と、申告のお名前は削除され、審査記録（指定したポーズを含む）は残る
    const admin = adminClient();
    const { data: verification } = await admin
      .from("age_verifications")
      .select(
        "status, storage_path, selfie_path, selfie_pose, family_name, given_name, reviewed_by, image_deleted_at",
      )
      .eq("user_id", userId)
      .single();
    expect(verification?.status).toBe("approved");
    expect(verification?.storage_path).toBeNull();
    expect(verification?.selfie_path).toBeNull();
    expect(verification?.family_name).toBeNull();
    expect(verification?.given_name).toBeNull();
    expect(verification?.selfie_pose).toBe(pose?.value);
    expect(verification?.image_deleted_at).not.toBeNull();
    const { data: objects } = await admin.storage.from("id-documents").list(userId);
    expect(objects ?? []).toHaveLength(0);

    const { data: profile } = await admin
      .from("profiles")
      .select("status, display_name, gender, seeking_gender, birth_date, age_verified_at")
      .eq("user_id", userId)
      .single();
    expect(profile).toMatchObject({
      status: "active",
      display_name: "ひより",
      gender: "female",
      seeking_gender: "male",
      birth_date: "1995-04-01",
    });

    // 設定：お相手探しのお休み
    await page.goto("/settings");
    const pause = page.getByRole("switch", { name: /お相手探しをお休みする/ });
    await pause.check();
    await expect(pause).toBeEnabled(); // 保存が終わるまで待つ
    await page.goto("/home");
    await expect(page.getByText("お相手探しはお休み中です")).toBeVisible();
  });

  test("提供エリア外は待機リストに入り、エリアが広がるとメールで知らせて手続きを再開できる", async ({
    page,
    browser,
  }) => {
    // 初期値は全国。運営が大阪府を外して提供エリアを絞った状態から始める
    await setServiceArea(PREFECTURE_CODES.filter((code) => code !== "27"));
    try {
      const email = uniqueEmail("waitlist");
      await loginWithEmail(page, email);
      await consentAndArea(page, "大阪府");
      await expect(page).toHaveURL(/\/waitlist$/);
      await expect(page.getByRole("heading", { name: "待機リストに登録しました" })).toBeVisible();

      // 待機中は年齢確認へ進めない
      await page.goto("/onboarding/age");
      await expect(page).toHaveURL(/\/waitlist$/);

      // 運営が大阪府を加える（全国に戻る）と、待機リストの人にメールで知らせる
      const operatorContext = await browser.newContext();
      const operator = await operatorContext.newPage();
      await loginAsOperator(operator);
      await operator.goto("/admin/areas");
      await operator.getByLabel("大阪府", { exact: true }).check();
      await operator.getByRole("button", { name: "提供エリアを保存する" }).click();
      await expect(
        operator.getByText(/保存しました。待機リストの \d+ 人に通知しました。/),
      ).toBeVisible();
      await operatorContext.close();

      await waitForMail(email, "お住まいの地域で提供を始めました");
      await page.goto("/onboarding");
      await expect(page).toHaveURL(/\/onboarding\/profile$/);
    } finally {
      // 後片付け：提供エリアを全国に戻す
      await setServiceArea(PREFECTURE_CODES);
    }
  });

  test("退会するとデータが消え、ログインできなくなる", async ({ page }) => {
    const email = uniqueEmail("leave");
    await loginWithEmail(page, email);
    await consentAndArea(page, "神奈川県");
    const userId = await findUserId(email);

    await page.goto("/settings");
    await page.getByRole("button", { name: "退会の手続きへ" }).click();
    // 退会の理由（任意。利用者と結び付けずに残す。設計判断 94）
    await page.getByLabel("料金が合わない").check();
    await page.getByLabel("その他").check();
    const reason = `退会の理由のテスト（${Date.now()}）`;
    await page.getByLabel("ひとこと（任意）").fill(reason);
    await page.getByLabel("退会すると元に戻せないことを理解しました").check();
    await page.getByRole("button", { name: "退会する" }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/home");
    await expect(page).toHaveURL(/\/login/);

    const admin = adminClient();
    const { data: profile } = await admin
      .from("profiles")
      .select("status, prefecture, deleted_at")
      .eq("user_id", userId)
      .single();
    expect(profile?.status).toBe("deleted");
    expect(profile?.prefecture).toBeNull();
    expect(profile?.deleted_at).not.toBeNull();

    const { data: reasons } = await admin
      .from("feedback")
      .select("user_id, reasons, body")
      .eq("source", "withdrawal")
      .eq("body", reason);
    expect(reasons).toEqual([{ user_id: null, reasons: ["price", "other"], body: reason }]);
  });

  test("規約の同意は、同意したあと戻っても開き直しても出さず、改定したときだけ1回出す（設計判断 175）", async ({
    page,
  }) => {
    const email = uniqueEmail("terms");
    await loginWithEmail(page, email);
    await expect(page).toHaveURL(/\/onboarding\/consent$/);
    await expect(page.getByRole("heading", { name: "はじめに、ご確認ください" })).toBeVisible();
    for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
    await page.getByRole("button", { name: "同意して次へ" }).click();
    await expect(page).toHaveURL(/\/onboarding\/area$/);

    // 戻る操作でも、直接開いても、済んだ同意の画面（「規約が改定されました」）は出さない。
    // 同意の画面は履歴に残さない（Web は router.replace）ので、戻ると同意の前の画面になる
    await page.goBack({ waitUntil: "commit" });
    await expect(page).not.toHaveURL(/\/onboarding\/consent$/);
    await expect(page.getByRole("heading", { name: "規約が改定されました" })).toHaveCount(0);
    await page.goto("/onboarding/consent");
    await expect(page).toHaveURL(/\/onboarding\/area$/);
    await expect(page.getByRole("heading", { name: "規約が改定されました" })).toHaveCount(0);

    // 規約を改定した（前の版に同意した人になる）ときは、1回だけ同意し直してもらう
    const userId = await findUserId(email);
    const { error } = await adminClient()
      .from("profiles")
      .update({ terms_version: "2026-01-01" })
      .eq("user_id", userId);
    if (error) throw error;
    await page.goto("/onboarding/area");
    await expect(page).toHaveURL(/\/onboarding\/consent$/);
    await expect(page.getByRole("heading", { name: "規約が改定されました" })).toBeVisible();
    await expect(page.getByText(/今回の主な変更：/)).toBeVisible();
    // 同意し直すときは、招待コードの欄を出さない
    await expect(page.getByLabel("招待コード（お持ちの方）")).toHaveCount(0);
    for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
    await page.getByRole("button", { name: "同意して次へ" }).click();
    await expect(page).toHaveURL(/\/onboarding\/area$/);
    await page.goto("/onboarding/consent");
    await expect(page).toHaveURL(/\/onboarding\/area$/);
    const { data: profile } = await adminClient()
      .from("profiles")
      .select("terms_version")
      .eq("user_id", userId)
      .single();
    expect(profile?.terms_version).toBe(TERMS_VERSION);
  });
});

test.describe("Expo アプリ向けの API", () => {
  test("Cookie なしで Bearer トークンだけで同意と居住地の登録ができる", async ({
    playwright,
    baseURL,
  }) => {
    const { createClient } = await import("@supabase/supabase-js");
    const { createApiClient } = await import("@sakini/api-client");
    const email = uniqueEmail("mobile");

    // アプリと同じく、メールの確認コード（8桁。設計判断 183）でログインしてアクセストークンを得る
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { error: otpError } = await supabase.auth.signInWithOtp({ email });
    expect(otpError).toBeNull();
    const mail = await waitForMail(email, "ログイン用のリンク");
    const code = extractLoginCode(mail.html);
    const { data: session, error: verifyError } = await supabase.auth.verifyOtp({
      email,
      token: code,
      type: "email",
    });
    expect(verifyError).toBeNull();
    const token = session.session?.access_token ?? null;

    // Cookie を持たない HTTP クライアントで、共有の API クライアントを使って呼ぶ
    const http = await playwright.request.newContext();
    const fetchWithoutCookies = (async (url: string, init: RequestInit) => {
      const res = await http.fetch(url, {
        method: init.method,
        headers: init.headers as Record<string, string>,
        data: init.body as string | undefined,
      });
      return new Response(new Uint8Array(await res.body()), {
        status: res.status(),
        headers: res.headers(),
      });
    }) as unknown as typeof fetch;
    const api = createApiClient({
      baseUrl: baseURL ?? "http://localhost:3000",
      getAccessToken: () => token,
      fetch: fetchWithoutCookies,
    });

    // アプリは、いまの規約の版をサーバーから読み、その版で同意する（設計判断 175）
    const { termsVersion } = await api.termsVersion();
    expect(termsVersion).toBe(TERMS_VERSION);
    // アプリは、Google Play の参照元から読んだ来た元を、登録の同意に付けて送る（設計判断 129）
    const installedAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const consent = await api.consent({
      termsVersion,
      agreements: ALL_AGREEMENTS,
      attribution: { source: "google-play", medium: "organic", landedAt: installedAt },
    });
    expect(consent.next).toBe("/onboarding/area");
    const { data: attribution, error: attributionError } = await adminClient()
      .from("signup_attributions")
      .select("platform, source, medium, campaign, landed_at")
      .eq("user_id", await findUserId(email))
      .single();
    if (attributionError) throw attributionError;
    expect(attribution).toMatchObject({
      platform: "app",
      source: "google-play",
      medium: "organic",
      campaign: null,
    });
    expect(new Date(attribution.landed_at ?? "").toISOString()).toBe(installedAt);
    const area = await api.setArea({ prefecture: "12" });
    expect(area).toMatchObject({ inServiceArea: true, next: "/onboarding/profile" });

    // トークンがなければ拒否される（いまの規約の版は、ログインしていなくても読める）
    const noToken = createApiClient({
      baseUrl: baseURL ?? "http://localhost:3000",
      fetch: fetchWithoutCookies,
    });
    await expect(noToken.setArea({ prefecture: "12" })).rejects.toMatchObject({
      code: "unauthorized",
    });
    await expect(noToken.termsVersion()).resolves.toEqual({ termsVersion: TERMS_VERSION });
    await http.dispose();
  });
});

test.describe("API の保護", () => {
  test("未ログイン・別サイトからの操作・運営者以外の管理APIは拒否する", async ({
    page,
    request,
  }) => {
    const anonymous = await request.post("/api/consent", { data: {} });
    expect(anonymous.status()).toBe(401);
    expect((await anonymous.json()).error.code).toBe("unauthorized");

    const email = uniqueEmail("guard");
    await loginWithEmail(page, email);
    await expect(page).toHaveURL(/\/onboarding\/consent$/);

    const crossSite = await page.request.post("/api/area", {
      data: { prefecture: "13" },
      headers: { Origin: "https://evil.example" },
    });
    expect(crossSite.status()).toBe(403);

    const notOperator = await page.request.put("/api/admin/areas", {
      data: { prefectures: ["13"] },
    });
    expect(notOperator.status()).toBe(403);

    const adminPage = await page.goto("/admin");
    expect(adminPage?.status()).toBe(404);

    const invalid = await page.request.post("/api/consent", {
      data: { termsVersion: "old", agreements: {} },
    });
    expect(invalid.status()).toBe(400);
    expect((await invalid.json()).error.code).toBe("validation_error");
  });
});

test.describe("運営者の二要素認証", () => {
  test("二要素認証をしていない運営者は、管理APIを使えず、管理画面では二要素認証へ送られる", async ({
    page,
  }) => {
    await resetOperator(OPERATOR_EMAIL);
    await loginWithEmail(page, OPERATOR_EMAIL);

    // 切り替えても害のない操作（E2E はいつも正式公開で流す）でも、二要素認証の前は拒否する
    const denied = await page.request.put("/api/admin/phase", {
      data: { phase: "live", notify: false },
    });
    expect(denied.status()).toBe(403);
    expect((await denied.json()).error.message).toContain("二要素認証");

    await page.goto("/admin");
    await expect(page).toHaveURL(/\/operator\/mfa$/);
    await expect(page.getByRole("heading", { level: 1, name: "二要素認証" })).toBeVisible();

    // 認証アプリを登録して二要素認証を済ませると、管理画面に入れる
    await completeOperatorMfa(page);
    await expect(page.getByRole("heading", { level: 1, name: "概要" })).toBeVisible();
  });
});
