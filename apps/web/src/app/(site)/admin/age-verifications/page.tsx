import Link from "next/link";
import {
  AGE_REJECT_REASON_DUPLICATE,
  AGE_REJECT_REASON_UNAVAILABLE,
  MINIMUM_AGE,
  PROFILE_STATUS_LABELS,
  REVIEW_STATUS_LABELS,
  STORAGE_BUCKETS,
  calculateAge,
  documentTypeLabel,
  prefectureName,
  selfiePoseOf,
  type ReviewStatus,
} from "@sakini/shared";
import type { Database } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import {
  ageCheckAgreement,
  ageCheckOutcomeLabel,
  ageCheckReasonLabel,
  detectedPoseLabel,
  type AgeCheckOutcome,
} from "@/lib/age-check";
import { ModerationButton } from "../moderation-button";
import { ReviewButtons } from "../review-buttons";
import { recordOperatorActions } from "@/lib/audit";
import { formatDateTime } from "@/lib/format";
import {
  collectNameMatches,
  identityKeySecret,
  identityNameKeys,
  type NameMatch,
} from "@/lib/identity-keys";
import {
  collectFaceChecks,
  faceMatchedUserIds,
  type FaceCheck,
  type FaceMatchKind,
} from "@/lib/identity-faces";

/** 署名URLの有効期間（秒）。身分証の画像は短くする */
const SIGNED_URL_TTL = 120;

type AgeCheck = Database["public"]["Tables"]["age_verification_checks"]["Row"];

/** 自撮りと見比べるプロフィールの写真 */
type ComparePhoto = { id: string; url: string; status: ReviewStatus };

/** 同じ人の可能性の相手（設計判断 188） */
type MatchedPerson = {
  user_id: string;
  display_name: string | null;
  status: keyof typeof PROFILE_STATUS_LABELS;
  created_at: string;
};

export default async function AgeVerificationQueue() {
  const { admin, operator } = await requireOperatorPage();

  const { data: rows, error } = await admin
    .from("age_verifications")
    .select(
      "id, user_id, document_type, storage_path, selfie_path, selfie_pose, family_name, given_name, created_at",
    )
    .eq("status", "pending")
    .order("created_at")
    .limit(20);
  if (error) throw error;

  // 身分証と自撮りを見たことを残す（設計判断 85）
  await recordOperatorActions(
    admin,
    operator.id,
    (rows ?? []).map((r) => ({
      action: "view_age_documents" as const,
      targetType: "age_verification",
      targetId: r.id,
      targetUserId: r.user_id,
    })),
  );

  const userIds = (rows ?? []).map((r) => r.user_id);
  const { data: profiles } =
    userIds.length > 0
      ? await admin
          .from("profiles")
          .select("user_id, birth_date, prefecture, display_name, reverification_requested_at")
          .in("user_id", userIds)
      : { data: [] };
  const profileById = new Map((profiles ?? []).map((p) => [p.user_id, p]));

  // 氏名と生年月日の符号で、同じ人の登録を探す（設計判断 188）。審査待ちの符号は、ここで作って比べるだけで残さない。
  // DB には承認済みの人と、利用停止のまま退会した人の符号が残っている
  const keySecret = identityKeySecret();
  const pendingKeys = (rows ?? []).flatMap((row) => {
    const birthDate = profileById.get(row.user_id)?.birth_date;
    if (!keySecret || !row.family_name || !birthDate) return [];
    const keys = identityNameKeys(
      { familyName: row.family_name, givenName: row.given_name, birthDate },
      keySecret,
    );
    return [{ verificationId: row.id, userId: row.user_id, keys }];
  });
  const pairs = pendingKeys.flatMap((p) => p.keys.map((key) => [p.verificationId, key] as const));
  const { data: storedMatches, error: matchError } =
    pairs.length > 0
      ? await admin.rpc("age_verification_name_matches", {
          p_verification_ids: pairs.map(([id]) => id),
          p_name_keys: pairs.map(([, key]) => key),
        })
      : { data: [], error: null };
  if (matchError) throw matchError;
  const matchesById = collectNameMatches(pendingKeys, storedMatches ?? []);
  // 自撮りの顔の数値で似ている人（設計判断 189）。ワーカーが数十分ごとに、審査待ちの自撮りを照らし合わせる
  const verificationIds = (rows ?? []).map((r) => r.id);
  const { data: faceRows, error: faceError } =
    verificationIds.length > 0
      ? await admin.rpc("age_verification_face_checks", { p_verification_ids: verificationIds })
      : { data: [], error: null };
  if (faceError) throw faceError;
  const faceById = collectFaceChecks(faceRows ?? []);
  // 照らし合わせを止めている間は、顔の欄を出さない（このページのどれかに結果があれば、動いているとみなす）
  const faceMatchingOn = faceById.size > 0;
  const matchedIds = [
    ...new Set([
      ...[...matchesById.values()].flat().map((m) => m.userId),
      ...faceMatchedUserIds(faceById),
    ]),
  ];
  const { data: matchedProfiles, error: matchedError } =
    matchedIds.length > 0
      ? await admin
          .from("profiles")
          .select("user_id, display_name, status, created_at")
          .in("user_id", matchedIds)
      : { data: [], error: null };
  if (matchedError) throw matchedError;
  const matchedById = new Map<string, MatchedPerson>(
    (matchedProfiles ?? []).map((p) => [p.user_id, p]),
  );
  // 自撮りの顔と、プロフィールの写真（承認済み・審査待ち）を見比べる。本人確認のやり直し（設計判断 83）だけでなく、
  // 初めての年齢確認でも並べ、他人の写真を登録の時点で見つける（設計判断 177）
  // 同じ人の可能性の相手の写真も、自撮りと見比べられるように並べる（設計判断 188）
  const photoUserIds = [...new Set([...userIds, ...matchedIds])];
  const { data: profilePhotos, error: photoError } =
    photoUserIds.length > 0
      ? await admin
          .from("photos")
          .select("id, user_id, storage_path, review_status")
          .in("user_id", photoUserIds)
          .in("review_status", ["approved", "pending"])
          .order("sort_order")
      : { data: [], error: null };
  if (photoError) throw photoError;
  const { data: photoSigned } =
    (profilePhotos ?? []).length > 0
      ? await admin.storage.from(STORAGE_BUCKETS.photos).createSignedUrls(
          (profilePhotos ?? []).map((p) => p.storage_path),
          SIGNED_URL_TTL,
        )
      : { data: [] };
  const photoUrlByPath = new Map((photoSigned ?? []).map((s) => [s.path, s.signedUrl]));
  const photosByUser = new Map<string, ComparePhoto[]>();
  for (const photo of profilePhotos ?? []) {
    const url = photoUrlByPath.get(photo.storage_path);
    if (!url) continue;
    photosByUser.set(photo.user_id, [
      ...(photosByUser.get(photo.user_id) ?? []),
      { id: photo.id, url, status: photo.review_status },
    ]);
  }
  // これまでの却下の回数（上限に達すると、本人は画面から出し直せない。設計判断 80）
  const { data: retries, error: retryError } =
    userIds.length > 0
      ? await admin.rpc("age_verification_retries", { p_user_ids: userIds })
      : { data: [], error: null };
  if (retryError) throw retryError;
  const retryById = new Map((retries ?? []).map((r) => [r.user_id, r]));

  const paths = (rows ?? [])
    .flatMap((r) => [r.storage_path, r.selfie_path])
    .filter((p): p is string => Boolean(p));
  const { data: signed } =
    paths.length > 0
      ? await admin.storage
          .from(STORAGE_BUCKETS.idDocuments)
          .createSignedUrls(paths, SIGNED_URL_TTL)
      : { data: [] };
  const urlByPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));

  // 機械の確認の結果（設計判断 174。β版の間は参考に出すだけ）と、運営の判断との突き合わせ
  const [{ data: checks, error: checkError }, { data: summary, error: summaryError }] =
    await Promise.all([
      verificationIds.length > 0
        ? admin.from("age_verification_checks").select("*").in("verification_id", verificationIds)
        : Promise.resolve({ data: [] as AgeCheck[], error: null }),
      admin.rpc("admin_age_check_summary"),
    ]);
  if (checkError) throw checkError;
  if (summaryError) throw summaryError;
  const checkById = new Map((checks ?? []).map((c) => [c.verification_id, c]));
  const agreement = ageCheckAgreement(summary ?? []);
  const anyChecks = (summary ?? []).length > 0;

  return (
    <div className="space-y-6">
      <PageTitle
        title="年齢確認の審査"
        lead={`次の4つを確かめてください。①書類の生年月日と申告の生年月日が一致し、${MINIMUM_AGE}歳以上である（書類の名称と発行者も写っていること）②自撮りの顔が、書類の写真と同じ人である ③自撮りが、指定したポーズになっている ④申告のお名前が、書類の氏名と同じである。「同じ人の可能性」や「顔が似ている人」が出たら、相手と同じ人かも確かめてください。審査が済むと、書類と自撮りの画像と、申告のお名前は削除されます。`}
      />
      <p className="text-sm">
        却下が上限に届き、画面から出し直せなくなった人は「
        <Link
          href="/admin/age-verifications/retries"
          className="font-bold text-brand-strong underline"
        >
          出し直しの上限に届いた人
        </Link>
        」で確かめ、出し直せるように戻せます（手順は docs/review-guide.md）。
      </p>
      {!keySecret ? (
        <Alert tone="warn" title="氏名と生年月日の照合をしていません">
          照合の鍵（ACCOUNT_SIGNAL_SECRET）が設定されていないため、同じ人の登録を探せず、承認しても符号を残しません（docs/deployment.md）。
        </Alert>
      ) : null}
      {anyChecks ? <AgreementTable agreement={agreement} /> : null}
      {(rows ?? []).length === 0 ? (
        <Alert tone="ok">審査待ちはありません。</Alert>
      ) : (
        <ul className="space-y-4">
          {(rows ?? []).map((row) => {
            const profile = profileById.get(row.user_id);
            const url = row.storage_path ? urlByPath.get(row.storage_path) : undefined;
            const selfieUrl = row.selfie_path ? urlByPath.get(row.selfie_path) : undefined;
            const pose = selfiePoseOf(row.selfie_pose);
            const age = profile?.birth_date ? calculateAge(profile.birth_date) : null;
            const reverify = Boolean(profile?.reverification_requested_at);
            const comparePhotos = photosByUser.get(row.user_id) ?? [];
            const retry = retryById.get(row.user_id);
            const nameMatches = matchesById.get(row.id) ?? [];
            return (
              <li key={row.id}>
                <Card className="space-y-4">
                  <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm">
                    <dt className="text-muted">申請日時</dt>
                    <dd>
                      {new Intl.DateTimeFormat("ja-JP", {
                        dateStyle: "medium",
                        timeStyle: "short",
                        timeZone: "Asia/Tokyo",
                      }).format(new Date(row.created_at))}
                    </dd>
                    <dt className="text-muted">書類</dt>
                    <dd>{documentTypeLabel(row.document_type)}</dd>
                    <dt className="text-muted">お名前（申告）</dt>
                    <dd className="font-bold">
                      {row.family_name ? (
                        <>
                          <span>{row.family_name}</span>
                          <span className="ml-3">{row.given_name ?? "（名なし）"}</span>
                        </>
                      ) : (
                        <span className="font-normal text-muted">—（氏名の欄を足す前の申請）</span>
                      )}
                    </dd>
                    <dt className="text-muted">申告の生年月日</dt>
                    <dd className="font-bold">
                      {profile?.birth_date ?? "未入力"}
                      {age !== null ? `（${age}歳）` : ""}
                    </dd>
                    <dt className="text-muted">居住地</dt>
                    <dd>{prefectureName(profile?.prefecture) ?? "—"}</dd>
                    <dt className="text-muted">これまでの却下</dt>
                    <dd>
                      {retry ? `${retry.rejections}回（上限${retry.max_rejections}回）` : "—"}
                    </dd>
                    <dt className="text-muted">利用者ID</dt>
                    <dd className="break-all text-xs">{row.user_id}</dd>
                  </dl>
                  {retry && retry.rejections + 1 >= retry.max_rejections ? (
                    <Alert tone="warn">
                      却下すると出し直しの上限に達し、本人は画面から出し直せなくなります（メールと画面でお問い合わせへ案内します）。
                    </Alert>
                  ) : null}
                  <NameMatches
                    matches={nameMatches}
                    people={matchedById}
                    photosByUser={photosByUser}
                  />
                  {faceMatchingOn && row.selfie_path ? (
                    <FaceMatches
                      check={faceById.get(row.id)}
                      people={matchedById}
                      photosByUser={photosByUser}
                    />
                  ) : null}
                  <ComparePhotos photos={comparePhotos} reverify={reverify} />
                  {age !== null && age < MINIMUM_AGE ? (
                    <Alert tone="danger">
                      申告の生年月日では{MINIMUM_AGE}歳未満です。承認できません。
                    </Alert>
                  ) : null}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <ReviewImage url={url} alt="提出された書類" caption="書類" />
                    <ReviewImage
                      url={selfieUrl}
                      alt="顔認証の自撮り"
                      caption={
                        pose
                          ? `自撮り（指定したポーズ：${pose.mark} ${pose.label}）`
                          : "自撮り（ポーズの指定なし）"
                      }
                    />
                  </div>
                  {!row.selfie_path ? (
                    <Alert tone="warn">
                      顔認証の自撮りがない申請です（顔認証を始める前の申請）。書類だけで審査してください。
                    </Alert>
                  ) : null}
                  {anyChecks ? (
                    <MachineCheck
                      check={checkById.get(row.id)}
                      declaredBirthDate={profile?.birth_date ?? null}
                      expectedPose={row.selfie_pose}
                    />
                  ) : null}
                  <ReviewButtons kind="age" id={row.id} />
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const MATCH_LABELS: Record<NameMatch["kind"] | FaceMatchKind, string> = {
  unavailable: "利用停止の人（退会後も含む）",
  registered: "登録済みのアカウント",
  pending: "審査待ちの別の申請",
};

/**
 * 同じ人の可能性（氏名と生年月日の符号が同じ。設計判断 188）。同姓同名で誕生日が同じ別の人のこともあるので、
 * 決めるのは運営が書類・自撮り・写真で確かめてから。同じ人と確かめたら、出し直せなくする却下の理由を選ぶ
 */
function NameMatches({
  matches,
  people,
  photosByUser,
}: {
  matches: NameMatch[];
  people: Map<string, MatchedPerson>;
  photosByUser: Map<string, ComparePhoto[]>;
}) {
  if (matches.length === 0) return null;
  const unavailable = matches.some((m) => m.kind === "unavailable");
  return (
    <section className="space-y-3" aria-label="同じ人の可能性">
      <Alert
        tone={unavailable ? "danger" : "warn"}
        title={`同じ人の可能性：氏名と生年月日が同じ人が${matches.length}人います`}
      >
        書類・自撮りと、相手の写真や登録の時期を見比べてください。同姓同名で誕生日が同じ別の人のこともあります。
        同じ人と確かめたら、
        {unavailable ? `利用停止の人は「${AGE_REJECT_REASON_UNAVAILABLE}」、` : ""}
        登録済みの人は「{AGE_REJECT_REASON_DUPLICATE}
        」で却下してください（画面から出し直せなくなります）。審査待ちどうしなら、先の申請を確かめてから決めます。
      </Alert>
      <ul className="space-y-3">
        {matches.map((match) => (
          <MatchedPersonItem
            key={match.userId}
            userId={match.userId}
            label={MATCH_LABELS[match.kind]}
            people={people}
            photosByUser={photosByUser}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * 自撮りの顔が似ている人（顔の数値の照らし合わせ。設計判断 189）。似ている度合いが高くても、親子・きょうだいや
 * よく似た別の人のこともあるので、決めるのは運営が書類・自撮り・写真で確かめてから。同じ人と確かめたら、
 * 出し直せなくする却下の理由を選ぶ（氏名と生年月日の照らし合わせと同じ）
 */
function FaceMatches({
  check,
  people,
  photosByUser,
}: {
  check: FaceCheck | undefined;
  people: Map<string, MatchedPerson>;
  photosByUser: Map<string, ComparePhoto[]>;
}) {
  if (!check || check.state === "waiting") {
    return (
      <p className="text-sm text-muted">
        顔の数値の照らし合わせは、まだ済んでいません（数十分ごとに照らし合わせます）。
      </p>
    );
  }
  if (check.state === "no_face") {
    return (
      <p className="text-sm text-muted">
        自撮りから顔を読み取れず、顔の数値の照らし合わせはできませんでした。
      </p>
    );
  }
  if (check.matches.length === 0) {
    return (
      <p className="text-sm text-muted">
        顔の数値の照らし合わせ：自撮りの顔が似ている人はいません。
      </p>
    );
  }
  const unavailable = check.matches.some((m) => m.kind === "unavailable");
  return (
    <section className="space-y-3" aria-label="顔が似ている人">
      <Alert
        tone={unavailable ? "danger" : "warn"}
        title={`顔が似ている人：自撮りの顔の数値が似ている人が${check.matches.length}人います`}
      >
        親子・きょうだいや、よく似た別の人のこともあります。書類・自撮りと、相手の写真や登録の時期を見比べてください。
        同じ人と確かめたら、
        {unavailable ? `利用停止の人は「${AGE_REJECT_REASON_UNAVAILABLE}」、` : ""}
        登録済みの人は「{AGE_REJECT_REASON_DUPLICATE}
        」で却下してください（画面から出し直せなくなります）。審査待ちどうしなら、先の申請を確かめてから決めます。
      </Alert>
      <ul className="space-y-3">
        {check.matches.map((match) => (
          <MatchedPersonItem
            key={match.userId}
            userId={match.userId}
            label={MATCH_LABELS[match.kind]}
            note={`似ている度合い ${match.similarity}`}
            people={people}
            photosByUser={photosByUser}
          />
        ))}
      </ul>
    </section>
  );
}

/** 同じ人の可能性の相手1人分（区分・表示名・状態・登録の時期と、プロフィールの写真3枚まで） */
function MatchedPersonItem({
  userId,
  label,
  note,
  people,
  photosByUser,
}: {
  userId: string;
  label: string;
  note?: string;
  people: Map<string, MatchedPerson>;
  photosByUser: Map<string, ComparePhoto[]>;
}) {
  const person = people.get(userId);
  const photos = (photosByUser.get(userId) ?? []).slice(0, 3);
  return (
    <li className="space-y-2 rounded-xl border border-line p-3 text-sm">
      <p>
        <span className="font-bold">{label}</span>
        {person ? (
          <span className="text-muted">
            ：{person.display_name ?? "（表示名なし）"}・{PROFILE_STATUS_LABELS[person.status]}・
            {formatDateTime(person.created_at)} 登録・{person.user_id.slice(0, 8)}
          </span>
        ) : (
          <span className="text-muted">：{userId.slice(0, 8)}</span>
        )}
      </p>
      {note ? <p className="font-bold">{note}</p> : null}
      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 sm:max-w-sm">
          {photos.map((photo, index) => (
            <li key={photo.id}>
              {/* 署名URLの画像は最適化サーバーを通さない */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.url}
                alt={`相手のプロフィールの写真（${index + 1}枚目）`}
                className="aspect-square w-full rounded-lg bg-line object-cover"
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">相手のプロフィールの写真はありません。</p>
      )}
    </li>
  );
}

/**
 * 自撮りと見比べるプロフィールの写真（承認済み・審査待ち。設計判断 83・177）。
 * 違う人の写真は、ここから非表示にできる（審査の状態が「却下」になり、本人にメールで知らせる）。
 * 本人確認のやり直しで違う人だったときは、年齢確認も却下する
 */
function ComparePhotos({ photos, reverify }: { photos: ComparePhoto[]; reverify: boolean }) {
  return (
    <section className="space-y-3" aria-label="プロフィールの写真">
      {reverify ? (
        <Alert tone="warn" title="本人確認のやり直し（なりすましの通報など）">
          自撮りの顔が、プロフィールの写真と同じ人かも確かめてください。違うときは却下し、写真を非表示にするか、通報の画面から利用停止にしてください。
        </Alert>
      ) : (
        <p className="text-sm">
          自撮りの顔と、プロフィールの写真の人が同じかも見てください。違う人の写真は「非表示にする」で外します（年齢確認の承認・却下は、書類と自撮りで決めます）。
        </p>
      )}
      {photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => (
            <li key={photo.id} className="space-y-1">
              {/* 署名URLの画像は最適化サーバーを通さない */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.url}
                alt={`プロフィールの写真（${index + 1}枚目）`}
                className="aspect-square w-full rounded-xl bg-line object-cover"
              />
              <p className="text-xs text-muted">{REVIEW_STATUS_LABELS[photo.status]}</p>
              <ModerationButton
                action="hide_photo"
                targetId={photo.id}
                reason="年齢確認の自撮りと違う人の写真"
                label="非表示にする"
                confirm="この写真を非表示にします。本人にはメールで知らせます（非表示にした写真は、本人が登録し直すまで戻せません）。"
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">プロフィールの写真はありません（写真は任意です）。</p>
      )}
    </section>
  );
}

/** 審査する画像（署名URL）。押すと別のタブで大きく開く */
function ReviewImage({ url, alt, caption }: { url?: string | null; alt: string; caption: string }) {
  return (
    <figure className="space-y-1">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="block">
          {/* 署名URLの画像は最適化サーバーを通さない */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={alt}
            className="max-h-80 w-full rounded-xl bg-line object-contain md:max-h-[32rem]"
          />
        </a>
      ) : (
        <Alert tone="warn">画像が見つかりません。</Alert>
      )}
      <figcaption className="text-sm font-bold">{caption}</figcaption>
    </figure>
  );
}

const OUTCOME_TONES: Record<AgeCheckOutcome, "ok" | "warn" | "info"> = {
  pass: "ok",
  review: "warn",
  error: "info",
};

/** 1件の機械の確認の結果。読み取った値は、審査が済むと DB から消える */
function MachineCheck({
  check,
  declaredBirthDate,
  expectedPose,
}: {
  check: AgeCheck | undefined;
  declaredBirthDate: string | null;
  expectedPose: string | null;
}) {
  if (!check) {
    return <p className="text-sm text-muted">機械の確認はまだです（数十分ごとに確かめます）。</p>;
  }
  const outcome = check.outcome as AgeCheckOutcome;
  const birthMatches =
    check.document_birth_date !== null && check.document_birth_date === declaredBirthDate;
  return (
    <section className="space-y-2" aria-label="機械の確認">
      <Alert
        tone={OUTCOME_TONES[outcome] ?? "info"}
        title={`機械の確認：${ageCheckOutcomeLabel(outcome)}`}
      >
        {check.reasons.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-5">
            {check.reasons.map((reason) => (
              <li key={reason}>{ageCheckReasonLabel(reason)}</li>
            ))}
          </ul>
        ) : (
          "書類の3項目・顔・ポーズを確かめられました。"
        )}
      </Alert>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted">書類の生年月日</dt>
        <dd>
          {check.document_birth_date ?? "読めない"}
          {check.document_birth_date ? (birthMatches ? "（申告と一致）" : "（申告と違う）") : ""}
        </dd>
        <dt className="text-muted">書類の名称・発行者</dt>
        <dd>
          {check.document_name ?? "—"}／{check.document_issuer ?? "—"}
        </dd>
        <dt className="text-muted">顔の似ている度合い</dt>
        <dd>
          {check.face_similarity !== null ? `${check.face_similarity}` : "—"}
          {check.face_threshold !== null ? `（基準 ${check.face_threshold}）` : ""}
        </dd>
        <dt className="text-muted">手の形</dt>
        <dd>
          {detectedPoseLabel(check.detected_pose)}
          {expectedPose && check.detected_pose
            ? check.detected_pose === expectedPose
              ? "（指定と同じ）"
              : "（指定と違う）"
            : ""}
        </dd>
      </dl>
      <p className="text-xs text-muted">
        β版の試しです。承認・却下は、これまでどおり目視で決めてください（設計判断 174）。
      </p>
    </section>
  );
}

const DECISION_LABELS = { pending: "審査待ち", approved: "承認", rejected: "却下" } as const;

/** 機械の結果と運営の判断の突き合わせ（過去90日）。自動の承認を入れるかを決める材料 */
function AgreementTable({ agreement }: { agreement: ReturnType<typeof ageCheckAgreement> }) {
  const outcomes: AgeCheckOutcome[] = ["pass", "review", "error"];
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-bold">機械の確認と運営の判断（過去90日）</h2>
      <p className="text-sm">
        機械が「3つとも確かめられた」のに運営が却下した申請：
        <span className="font-bold">
          {agreement.passButRejected}件（判断の済んだ {agreement.passDecided}件のうち）
        </span>
        。運営が承認した {agreement.approved}件のうち、機械も確かめられたもの：
        <span className="font-bold">{agreement.approvedAndPassed}件</span>。
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">機械の結果</th>
              {Object.values(DECISION_LABELS).map((label) => (
                <th key={label} className="py-1 pr-3 font-normal">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {outcomes.map((outcome) => (
              <tr key={outcome} className="border-t border-line">
                <th scope="row" className="py-1 pr-3 font-normal">
                  {ageCheckOutcomeLabel(outcome)}
                </th>
                {(Object.keys(DECISION_LABELS) as (keyof typeof DECISION_LABELS)[]).map(
                  (decision) => (
                    <td key={decision} className="py-1 pr-3">
                      {agreement.counts[outcome][decision]}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        β版の間は、機械の結果を参考に出すだけです。自動の承認は、この表で「確かめられたのに却下」が十分に少ないことを確かめてから、正式公開の前に決めます。
      </p>
    </Card>
  );
}
