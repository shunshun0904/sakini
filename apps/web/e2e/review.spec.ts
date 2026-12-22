import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  AGE_DUPLICATE_TEXT,
  AGE_REJECT_REASON_DUPLICATE,
  AGE_REJECT_REASON_MINOR,
  AGE_RETRY_BLOCKED_TEXT,
  REVERIFICATION_TEXT,
  SIGNED_OUT_TEXT,
  TERMS_VERSION,
} from "@sakini/shared";
import {
  SAMPLE_ANSWERS,
  addPhoto,
  adminClient,
  completeMember,
  fillAgeName,
  findUserId,
  loginAsOperator,
  loginWithEmail,
  uniqueEmail,
  uniqueFamilyName,
  waitForMail,
  choose,
} from "./helpers";

/**
 * 審査の却下と出し直し、ログアウト（テストの抜けを埋める。Notion #66）。
 * 年齢確認は書類と自撮りを出し直せ（ポーズは新しくなる）、写真は別の写真を登録し直せる。
 */

test("年齢確認を却下されたら、理由のメールが届き、ポーズを選び直して出し直し、承認される", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-review-age");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  // 同意と居住地は済んだところから始める（その画面は onboarding.spec.ts で確かめている）
  const { error } = await adminClient()
    .from("profiles")
    .update({
      consented_at: new Date().toISOString(),
      terms_version: TERMS_VERSION,
      prefecture: "13",
    })
    .eq("user_id", userId);
  if (error) throw error;

  const submit = async () => {
    await page.goto("/onboarding/age");
    await expect(page.getByRole("note", { name: "自撮りのポーズ" })).toBeVisible();
    await choose(page, /^書類の種類/, "運転免許証");
    await fillAgeName(page);
    await page.getByLabel(/^生年月日/).fill("1996-06-06");
    await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
    await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
    await page.getByRole("button", { name: "提出する" }).click();
    await expect(page).toHaveURL(/\/onboarding\/profile$/);
  };
  // 申請すると、指定したポーズは使い終わる（出し直すときは、ポーズを選び直す）
  const challenges = async () => {
    const { count } = await adminClient()
      .from("selfie_challenges")
      .select("user_id", { count: "exact", head: true })
      .eq("user_id", userId);
    return count ?? 0;
  };

  await submit();
  expect(await challenges()).toBe(0);

  // 運営者が理由を選んで却下する
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/age-verifications");
  const card = operator.locator("section", { hasText: userId });
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: "画像が不鮮明で読み取れない" }).click();
  await card.getByRole("button", { name: "却下する" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);

  // 本人に理由のメールが届き、年齢確認の画面で理由を見て出し直せる
  const mail = await waitForMail(email, "年齢確認をやり直してください");
  expect(mail.text).toContain("理由：画像が不鮮明で読み取れない");
  await page.goto("/onboarding/age");
  await expect(page.getByText("提出いただいた書類・自撮りでは確認できませんでした")).toBeVisible();
  await expect(page.getByText("理由：画像が不鮮明で読み取れない")).toBeVisible();
  expect(await challenges()).toBe(1);
  await submit();

  // 運営者が承認すると、ホームに入れる状態になる
  await operator.goto("/admin/age-verifications");
  await operator
    .locator("section", { hasText: userId })
    .getByRole("button", { name: "承認" })
    .click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);

  // 運営の操作の記録に、身分証と自撮りを見たことと、審査したことが残る（設計判断 85）
  await operator.goto(`/admin/audit?user=${userId}`);
  await expect(operator.getByText("身分証と自撮りを見た").first()).toBeVisible();
  await expect(operator.getByText("年齢確認を審査した").first()).toBeVisible();
  await expect(operator.getByText('"decision":"rejected"').first()).toBeVisible();
  await operatorContext.close();
  await waitForMail(email, "年齢確認が完了しました");

  // 記録は2件（却下と承認）。却下の理由も残る
  const { data: rows } = await adminClient()
    .from("age_verifications")
    .select("status, reject_reason, selfie_pose")
    .eq("user_id", userId)
    .order("created_at");
  expect(rows?.map(({ status, reject_reason }) => ({ status, reject_reason }))).toEqual([
    { status: "rejected", reject_reason: "画像が不鮮明で読み取れない" },
    { status: "approved", reject_reason: null },
  ]);
  // どちらの申請にも、そのとき指定したポーズが記録されている
  expect(rows?.every((r) => r.selfie_pose !== null)).toBe(true);
});

test("年齢確認で18歳未満と分かったら、登録の内容を消してログインできなくする（審査の記録は残る。設計判断 135）", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-review-minor");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  const admin = adminClient();
  // 同意と居住地は済んだところから始める（その画面は onboarding.spec.ts で確かめている）
  const { error } = await admin
    .from("profiles")
    .update({
      consented_at: new Date().toISOString(),
      terms_version: TERMS_VERSION,
      prefecture: "13",
    })
    .eq("user_id", userId);
  if (error) throw error;

  // 質問票は年齢確認より先に答えられる（API で埋める。画面の操作は onboarding.spec.ts で確かめている）
  const saved = await page.request.put("/api/questionnaire", { data: { answers: SAMPLE_ANSWERS } });
  expect(saved.status()).toBe(200);

  await page.goto("/onboarding/age");
  await choose(page, /^書類の種類/, "運転免許証");
  await fillAgeName(page);
  await page.getByLabel(/^生年月日/).fill("1996-06-06");
  await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
  await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
  await page.getByRole("button", { name: "提出する" }).click();
  // 審査を待つ間に、あなたのAIへ進める
  await expect(page).toHaveURL(/\/onboarding\/agent$/);

  // 運営者が書類を見て、18歳未満と分かったので却下する
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/age-verifications");
  const card = operator.locator("section", { hasText: userId });
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: AGE_REJECT_REASON_MINOR }).click();
  await expect(card.getByText("この理由で却下すると、登録の内容を消します")).toBeVisible();
  await card.getByRole("button", { name: "却下して登録を消す" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
  await operatorContext.close();

  // 本人にメールが届き、登録の内容は消え、ログインできない
  const mail = await waitForMail(email, "ご利用いただけません");
  expect(mail.text).toContain("18歳未満の方はご利用いただけません");
  expect(mail.text).not.toContain("/onboarding/age");
  const { count: answers } = await admin
    .from("questionnaire_answers")
    .select("question_id", { count: "exact", head: true })
    .eq("user_id", userId);
  expect(answers).toBe(0);
  const { data: profile } = await admin
    .from("profiles")
    .select("status, deleted_at")
    .eq("user_id", userId)
    .single();
  expect(profile?.status).toBe("deleted");
  expect(profile?.deleted_at).not.toBeNull();
  await page.goto("/home");
  await expect(page).toHaveURL(/\/login/);

  // 審査の記録は残る（理由も）
  const { data: rows } = await admin
    .from("age_verifications")
    .select("status, reject_reason")
    .eq("user_id", userId);
  expect(rows).toEqual([{ status: "rejected", reject_reason: AGE_REJECT_REASON_MINOR }]);
});

test("初めての年齢確認でも、自撮りと見比べるプロフィールの写真が並び、違う人の写真は非表示にできる（設計判断 177）", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-review-compare");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  const admin = adminClient();
  // 同意と居住地は済み、写真を1枚出して審査を待っている
  const { error } = await admin
    .from("profiles")
    .update({
      consented_at: new Date().toISOString(),
      terms_version: TERMS_VERSION,
      prefecture: "13",
    })
    .eq("user_id", userId);
  if (error) throw error;
  const photoId = await addPhoto(userId, "pending");

  await page.goto("/onboarding/age");
  await choose(page, /^書類の種類/, "運転免許証");
  await fillAgeName(page);
  await page.getByLabel(/^生年月日/).fill("1996-06-06");
  await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
  await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
  await page.getByRole("button", { name: "提出する" }).click();
  await expect(page).toHaveURL(/\/onboarding\/profile$/);

  // 本人確認のやり直しでなくても、審査待ちの写真まで自撮りの横に並ぶ
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/age-verifications");
  const card = operator.locator("section", { hasText: userId });
  const photos = card.getByRole("region", { name: "プロフィールの写真" });
  await expect(photos.getByRole("img", { name: "プロフィールの写真（1枚目）" })).toBeVisible();
  await expect(photos.getByText("審査待ち", { exact: true })).toBeVisible();

  // 自撮りと違う人の写真は、確かめてから非表示にする（本人にはメールで知らせる）
  await photos.getByRole("button", { name: "非表示にする" }).click();
  await photos.getByRole("button", { name: "非表示にする" }).click();
  await expect(
    photos.getByText("プロフィールの写真はありません（写真は任意です）。"),
  ).toBeVisible();
  await waitForMail(email, "プロフィールの写真を非表示にしました");
  const { data: photo } = await admin
    .from("photos")
    .select("review_status, reject_reason")
    .eq("id", photoId)
    .single();
  expect(photo).toEqual({
    review_status: "rejected",
    reject_reason: "年齢確認の自撮りと違う人の写真",
  });

  // 顔が書類の写真と照合できないときの理由を選んで却下でき、その理由が本人に届く
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: "自撮りの顔が書類の写真と照合できない" }).click();
  await card.getByRole("button", { name: "却下する" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
  await operatorContext.close();
  const mail = await waitForMail(email, "年齢確認をやり直してください");
  expect(mail.text).toContain("理由：自撮りの顔が書類の写真と照合できない");
});

test("年齢確認の却下が上限（3回）に達すると、メールと画面でお問い合わせへ案内し、運営が戻すと出し直せる", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-review-age-limit");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  // 同意と居住地は済み、これまでに2回却下されている（審査が済んだ画像は消えている）
  const admin = adminClient();
  const { error } = await admin
    .from("profiles")
    .update({
      consented_at: new Date().toISOString(),
      terms_version: TERMS_VERSION,
      prefecture: "13",
    })
    .eq("user_id", userId);
  if (error) throw error;
  const now = Date.now();
  const { error: pastError } = await admin.from("age_verifications").insert(
    [1, 2].map((n) => ({
      user_id: userId,
      document_type: "drivers_license" as const,
      status: "rejected" as const,
      reject_reason: `書類の文字が読めません（${n}回目）`,
      created_at: new Date(now - (3 - n) * 3_600_000).toISOString(),
      reviewed_at: new Date(now - (3 - n) * 3_600_000 + 60_000).toISOString(),
      image_deleted_at: new Date(now - (3 - n) * 3_600_000 + 60_000).toISOString(),
    })),
  );
  if (pastError) throw pastError;

  // 3回目を出す
  await page.goto("/onboarding/age");
  await expect(page.getByText("理由：書類の文字が読めません（2回目）")).toBeVisible();
  await choose(page, /^書類の種類/, "運転免許証");
  await fillAgeName(page);
  await page.getByLabel(/^生年月日/).fill("1996-06-06");
  await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
  await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
  await page.getByRole("button", { name: "提出する" }).click();
  await expect(page).toHaveURL(/\/onboarding\/profile$/);

  // 運営者の画面に、これまでの却下の回数と、却下すると上限に達することが出る
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/age-verifications");
  const card = operator.locator("section", { hasText: userId });
  await expect(card.getByText("2回（上限3回）")).toBeVisible();
  await expect(card.getByText(/却下すると出し直しの上限に達し/)).toBeVisible();
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: "画像が不鮮明で読み取れない" }).click();
  await card.getByRole("button", { name: "却下する" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);

  // メールは出し直しではなく、お問い合わせへ案内する
  const mail = await waitForMail(email, "年齢確認について、お問い合わせをお願いします");
  expect(mail.text).toContain("理由：画像が不鮮明で読み取れない");
  expect(mail.text).toContain("出し直しの回数が上限に達したため");
  expect(mail.text).toContain("/contact");

  // 画面も、出し直しのフォームの代わりにお問い合わせへ案内する
  await page.goto("/onboarding/age");
  await expect(page.getByText(AGE_RETRY_BLOCKED_TEXT.title)).toBeVisible();
  await expect(page.getByText("前回の理由：画像が不鮮明で読み取れない")).toBeVisible();
  await expect(page.getByRole("button", { name: "提出する" })).toHaveCount(0);
  await expect(
    page.getByRole("main").getByRole("link", { name: "お問い合わせ", exact: true }),
  ).toHaveAttribute("href", "/contact");

  // 画面を通さずに申請しても受け付けない（RLS でも止まる）
  const direct = await page.request.post("/api/age-verifications", {
    data: {
      documentType: "drivers_license",
      storagePath: `${userId}/document.jpg`,
      selfiePath: `${userId}/selfie.jpg`,
      birthDate: "1996-06-06",
      familyName: "Yamada",
    },
  });
  expect(direct.status()).toBe(403);

  // 運営がお問い合わせで確かめ、管理画面から出し直せるように戻す（それより前の却下は数えない。設計判断 177）
  await operator.goto("/admin/age-verifications");
  await operator.getByRole("link", { name: "出し直しの上限に届いた人" }).click();
  const blocked = operator.locator("section", { hasText: userId });
  await expect(blocked.getByText("3回（上限3回）")).toBeVisible();
  await expect(blocked.getByText(/画像が不鮮明で読み取れない/)).toBeVisible();
  await blocked.getByRole("button", { name: "出し直せるように戻す" }).click();
  await blocked.getByRole("button", { name: "出し直せるように戻す" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
  // 上限に届いていない人の回数は戻さない
  const again = await operator.request.post(`/api/admin/age-retries/${userId}/reset`);
  expect(again.status()).toBe(409);
  // 戻したことは操作の記録に残る
  await operator.goto(`/admin/audit?user=${userId}`);
  await expect(operator.getByText("年齢確認の出し直しの回数を戻した")).toBeVisible();
  await operatorContext.close();

  await page.reload();
  await expect(page.getByRole("button", { name: "提出する" })).toBeVisible();
  await expect(page.getByText("理由：画像が不鮮明で読み取れない")).toBeVisible();
  await expect(page.getByText(AGE_RETRY_BLOCKED_TEXT.title)).toHaveCount(0);
});

test("同じ氏名と生年月日の人がすでに登録していると、審査の画面に「同じ人の可能性」が出て、出し直せなくする却下ができる（設計判断 188）", async ({
  page,
  browser,
}) => {
  const admin = adminClient();
  const familyName = uniqueFamilyName();
  const birthDate = "1994-04-04";
  // 同意と居住地は済んだところから始める
  const prepare = async (target: Page, email: string) => {
    await loginWithEmail(target, email);
    const id = await findUserId(email);
    const { error } = await admin
      .from("profiles")
      .update({
        consented_at: new Date().toISOString(),
        terms_version: TERMS_VERSION,
        prefecture: "13",
      })
      .eq("user_id", id);
    if (error) throw error;
    return id;
  };
  const submit = async (target: Page, family: string, given: string) => {
    await target.goto("/onboarding/age");
    await choose(target, /^書類の種類/, "運転免許証");
    await fillAgeName(target, family, given);
    await target.getByLabel(/^生年月日/).fill(birthDate);
    await target.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
    await target.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
    await target.getByRole("button", { name: "提出する" }).click();
    await expect(target).toHaveURL(/\/onboarding\/profile$/);
  };

  // 先に登録した人。承認すると、氏名は消え、氏名と生年月日の符号だけが残る
  const firstContext = await browser.newContext();
  const first = await firstContext.newPage();
  const firstId = await prepare(first, uniqueEmail("e2e-review-dup-first"));
  await submit(first, familyName, "Taro");
  await firstContext.close();
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/age-verifications");
  const firstCard = operator.locator("section", { hasText: firstId });
  await expect(firstCard.getByRole("region", { name: "同じ人の可能性" })).toHaveCount(0);
  await firstCard.getByRole("button", { name: "承認" }).click();
  await expect(operator.locator("section", { hasText: firstId })).toHaveCount(0);

  // 同じ人が別のメールアドレスで登録し直す（大文字と小文字や、姓と名の順が違っても見つかる）
  const email = uniqueEmail("e2e-review-dup-second");
  const userId = await prepare(page, email);
  await submit(page, "TARO", familyName.toUpperCase());

  await operator.goto("/admin/age-verifications");
  const card = operator.locator("section", { hasText: userId });
  const matches = card.getByRole("region", { name: "同じ人の可能性" });
  await expect(
    matches.getByText("同じ人の可能性：氏名と生年月日が同じ人が1人います"),
  ).toBeVisible();
  await expect(matches.getByText("登録済みのアカウント")).toBeVisible();
  await expect(matches.getByText(firstId.slice(0, 8))).toBeVisible();

  // 同じ人と確かめたら、出し直せなくする理由で却下する
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: AGE_REJECT_REASON_DUPLICATE, exact: true }).click();
  await expect(card.getByText("この理由で却下すると、画面から出し直せなくなります")).toBeVisible();
  await card.getByRole("button", { name: "却下して出し直せなくする" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);

  const mail = await waitForMail(email, AGE_DUPLICATE_TEXT.title);
  expect(mail.text).toContain("前のアカウントでログインしてください");
  expect(mail.text).toContain("/contact");

  // 却下の回数の上限（3回）を待たずに、画面から出し直せなくなる（理由は「前回の理由」として出さない）
  await page.goto("/onboarding/age");
  await expect(page.getByText(AGE_DUPLICATE_TEXT.title)).toBeVisible();
  await expect(page.getByRole("button", { name: "提出する" })).toHaveCount(0);
  await expect(page.getByText(/前回の理由/)).toHaveCount(0);
  const direct = await page.request.post("/api/age-verifications", {
    data: {
      documentType: "drivers_license",
      storagePath: `${userId}/document.jpg`,
      selfiePath: `${userId}/selfie.jpg`,
      birthDate,
      familyName,
    },
  });
  expect(direct.status()).toBe(403);

  // 運営の「出し直しの上限に届いた人」にも出る（別の人と分かったときは、ここから戻せる）
  await operator.goto("/admin/age-verifications/retries");
  await expect(
    operator
      .locator("section", { hasText: userId })
      .getByText(/同じ人の登録として却下したので、上限の前に止めています/),
  ).toBeVisible();
  await operatorContext.close();
});

test("自撮りの顔の数値が似ている人がいると、審査の画面に「顔が似ている人」が出る（設計判断 189）", async ({
  browser,
}) => {
  const admin = adminClient();
  // 氏名と生年月日は別の2人（顔の照らし合わせだけで見つかることを確かめる）
  const submitAs = async (prefix: string, birthDate: string) => {
    const context = await browser.newContext();
    const target = await context.newPage();
    const email = uniqueEmail(prefix);
    await loginWithEmail(target, email);
    const id = await findUserId(email);
    const { error } = await admin
      .from("profiles")
      .update({
        consented_at: new Date().toISOString(),
        terms_version: TERMS_VERSION,
        prefecture: "13",
      })
      .eq("user_id", id);
    if (error) throw error;
    await target.goto("/onboarding/age");
    await choose(target, /^書類の種類/, "運転免許証");
    await fillAgeName(target, uniqueFamilyName(), "Hanako");
    await target.getByLabel(/^生年月日/).fill(birthDate);
    await target.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
    await target.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
    await target.getByRole("button", { name: "提出する" }).click();
    await expect(target).toHaveURL(/\/onboarding\/profile$/);
    await context.close();
    const { data, error: verificationError } = await admin
      .from("age_verifications")
      .select("id")
      .eq("user_id", id)
      .eq("status", "pending")
      .single();
    if (verificationError) throw verificationError;
    return { userId: id, verificationId: data.id };
  };
  const first = await submitAs("e2e-review-face-first", "1995-05-05");
  const second = await submitAs("e2e-review-face-second", "1996-06-06");

  // ワーカー（Rekognition のコレクション）の代わりに、照らし合わせの結果を DB 関数で残す。
  // 先の人の顔を登録し、あとの人の照らし合わせで先の人の顔が見つかった、とする
  const { data: claimed, error: claimError } = await admin.rpc("claim_identity_faces", {
    p_limit: 1000,
  });
  if (claimError) throw claimError;
  // E2E の管理用クライアントは DB の型を持たないので、行の形をここで決める
  const claimedIds = (claimed as { verification_id: string }[]).map((c) => c.verification_id);
  expect(claimedIds).toEqual(expect.arrayContaining([first.verificationId, second.verificationId]));
  const firstFace = randomUUID();
  for (const [verificationId, faceId, matches] of [
    [first.verificationId, firstFace, []],
    [second.verificationId, randomUUID(), [{ face_id: firstFace, similarity: 99.25 }]],
  ] as const) {
    const { data: recorded, error } = await admin.rpc("record_identity_face", {
      p_verification_id: verificationId,
      p_face_id: faceId,
      p_matches: matches,
    });
    if (error) throw error;
    expect(recorded).toBe(true);
  }

  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/age-verifications");
  const secondCard = operator.locator("section", { hasText: second.userId });
  const faces = secondCard.getByRole("region", { name: "顔が似ている人" });
  await expect(
    faces.getByText("顔が似ている人：自撮りの顔の数値が似ている人が1人います"),
  ).toBeVisible();
  // 先の人はまだ審査待ち（どちらの申請からも、相手が見える）
  await expect(faces.getByText("審査待ちの別の申請")).toBeVisible();
  await expect(faces.getByText("似ている度合い 99.25")).toBeVisible();
  await expect(faces.getByText(first.userId.slice(0, 8))).toBeVisible();
  const firstCard = operator.locator("section", { hasText: first.userId });
  await expect(
    firstCard.getByRole("region", { name: "顔が似ている人" }).getByText(second.userId.slice(0, 8)),
  ).toBeVisible();
  // 氏名と生年月日は違うので、そちらの「同じ人の可能性」は出ない
  await expect(secondCard.getByRole("region", { name: "同じ人の可能性" })).toHaveCount(0);

  // 先の人を承認すると、登録済みのアカウントとして出る
  await firstCard.getByRole("button", { name: "承認" }).click();
  await expect(operator.locator("section", { hasText: first.userId })).toHaveCount(0);
  await operator.goto("/admin/age-verifications");
  await expect(faces.getByText("登録済みのアカウント")).toBeVisible();
  await expect(faces.getByText(first.userId.slice(0, 8))).toBeVisible();

  // 却下すると、顔の数値は Rekognition から消す順番待ちに入る（ワーカーが消す）
  await secondCard.getByRole("button", { name: "却下" }).click();
  await secondCard.getByRole("button", { name: AGE_REJECT_REASON_DUPLICATE, exact: true }).click();
  await secondCard.getByRole("button", { name: "却下して出し直せなくする" }).click();
  await expect(operator.locator("section", { hasText: second.userId })).toHaveCount(0);
  const { data: queued, error: queueError } = await admin.rpc("identity_face_deletions_due", {
    p_limit: 1000,
  });
  if (queueError) throw queueError;
  const queuedIds = (queued as { verification_id: string }[]).map((q) => q.verification_id);
  expect(queuedIds).toContain(second.verificationId);
  expect(queuedIds).not.toContain(first.verificationId);
  await operatorContext.close();
});

test("なりすましの通報で本人確認のやり直しを頼むと、出し直して承認されるまでお休みになる", async ({
  page,
  browser,
}) => {
  const admin = adminClient();
  const email = uniqueEmail("e2e-reverify");
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "あかり", "female");
  const { data: reporter, error: reporterError } = await admin.auth.admin.createUser({
    email: uniqueEmail("e2e-reverify-reporter"),
    email_confirm: true,
  });
  if (reporterError) throw reporterError;
  await completeMember(reporter.user.id, "そら", "male");
  try {
    // そらから「なりすまし」の通報が届いている（通報の画面は matching.spec.ts で確かめている）
    const { data: report, error: reportError } = await admin
      .from("reports")
      .insert({
        reporter_id: reporter.user.id,
        reported_id: userId,
        category: "impersonation",
        reason: "写真が別の人のようです",
      })
      .select("id")
      .single();
    if (reportError) throw reportError;

    // 運営が通報の画面から、本人確認のやり直しを頼む（確かめてから）
    const operatorContext = await browser.newContext();
    const operator = await operatorContext.newPage();
    await loginAsOperator(operator);
    await operator.goto(`/admin/reports/${report.id}`);
    await operator.getByRole("button", { name: "本人確認のやり直しを頼む" }).click();
    await operator.getByRole("button", { name: "本人確認のやり直しを頼む" }).click();
    await expect(operator.getByText("本人確認のやり直しを頼んでいます")).toBeVisible();
    await expect(operator.getByText("本人確認のやり直しを依頼", { exact: true })).toBeVisible();

    // 本人にメールが届く。ホームやメッセージを開くと、年齢確認の画面へ移る
    const mail = await waitForMail(email, "本人確認のやり直しのお願い");
    expect(mail.text).toContain("/onboarding/age");
    await loginWithEmail(page, email);
    await page.goto("/home");
    await expect(page).toHaveURL(/\/onboarding\/age$/);
    await expect(page.getByText(REVERIFICATION_TEXT.title)).toBeVisible();
    await page.goto("/messages");
    await expect(page).toHaveURL(/\/onboarding\/age$/);

    // 書類と自撮りを出し直すと、やり直しの審査中になる
    await choose(page, /^書類の種類/, "運転免許証");
    await fillAgeName(page);
    await page.getByLabel(/^生年月日/).fill("1993-03-03");
    await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
    await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
    await page.getByRole("button", { name: "提出する" }).click();
    await expect(
      page.getByRole("heading", { name: REVERIFICATION_TEXT.pendingTitle }),
    ).toBeVisible();

    // 運営の審査の画面に、やり直しであることと、見比べるプロフィールの写真が出る
    await operator.goto("/admin/age-verifications");
    const card = operator.locator("section", { hasText: userId });
    await expect(card.getByText("本人確認のやり直し（なりすましの通報など）")).toBeVisible();
    await expect(card.getByRole("img", { name: "プロフィールの写真（1枚目）" })).toBeVisible();
    await card.getByRole("button", { name: "承認" }).click();
    await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
    await operatorContext.close();

    // 済んだことのメールが届き、ホームに戻れる
    await waitForMail(email, "本人確認が完了しました");
    await page.goto("/home");
    await expect(page).toHaveURL(/\/home$/);
  } finally {
    // 後の実行の日次バッチに混ざらないよう、一時停止にする
    await admin
      .from("profiles")
      .update({ status: "paused" })
      .in("user_id", [userId, reporter.user.id]);
  }
});

test("写真を却下されたら、却下と表示されてメールが届き、別の写真を登録し直せる", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-review-photo");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "はると", "male");

  await loginWithEmail(page, email);
  await page.goto("/onboarding/profile?step=photos");
  await page.locator('input[type="file"]').setInputFiles("e2e/fixtures/sample-photo.jpg");
  await expect(page.getByText("審査待ち", { exact: true })).toBeVisible();

  // 運営者が却下する
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/photos");
  const card = operator.locator("section", { hasText: userId });
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: "プロフィール写真として不適切" }).click();
  await card.getByRole("button", { name: "却下する" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
  await operatorContext.close();

  const mail = await waitForMail(email, "写真が承認されませんでした");
  expect(mail.text).toContain("理由：プロフィール写真として不適切");

  // 本人の画面では「却下」と出て、別の写真を登録し直せる（審査待ちになる）
  await page.reload();
  await expect(page.getByText("却下", { exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles("e2e/fixtures/sample-photo.jpg");
  await expect(page.getByText("審査待ち", { exact: true })).toBeVisible();
  const { data: rows } = await adminClient()
    .from("photos")
    .select("review_status")
    .eq("user_id", userId)
    .order("created_at");
  expect(rows?.map((r) => r.review_status)).toEqual(["rejected", "pending"]);
});

test("ログアウトすると、ログインの画面に「ログアウトしました」と出て、ログインが要る画面と API は使えなくなる", async ({
  page,
}) => {
  const email = uniqueEmail("e2e-logout");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  await completeMember(created.user.id, "ゆい", "female");

  await loginWithEmail(page, email);
  await page.goto("/settings");
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  // ログアウトしたことが分かるよう、ログインの画面に知らせを出す（設計判断 160）
  await expect(page).toHaveURL(/\/login\?signed_out=1$/);
  await expect(page.getByText(SIGNED_OUT_TEXT)).toBeVisible();

  await page.goto("/home");
  await expect(page).toHaveURL(/\/login\?next=%2Fhome$/);
  // この端末のセッションは消えていて、API も使えない
  // （すぐにログインし直すと、Supabase の認証がメールの送りすぎとして断るため、ここでは確かめない）
  const response = await page.request.get("/api/referrals/me");
  expect(response.status()).toBe(401);
});
