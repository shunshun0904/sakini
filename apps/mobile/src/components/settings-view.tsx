import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  ACQUAINTANCE_TEXT,
  AI_PROMISE_TEXT,
  AI_CHAT_TEXT,
  BLOCK_LIST_TEXT,
  AUTO_MATCHING_TEXT,
  DISCOVER_TEXT,
  EMAIL_CHANGE_TEXT,
  EMAIL_REGISTRATION_TEXT,
  PATHS,
  PROFILE_STATUS_LABELS,
  RESEARCH_TEXT,
  WITHDRAWAL_CHOICE_TEXT,
  WITHDRAWAL_REASONS,
  needsWithdrawalChoice,
  withdrawalOptions,
  type AppWebPage,
  type MembershipProvider,
  type ProfileStatus,
  type SettingsResponse,
  type SettingsUpdateRequest,
  type WithdrawalChoice,
  type WithdrawalReason,
  type WithdrawalRefundNotice,
} from "@sakini/shared";
import type { SettingsData } from "@/lib/settings";
import { font, makeStyles, radius, space } from "@/theme";
import { EmailChange } from "./email-change";
import { SignOutEverywhere } from "./sign-out-everywhere";
import {
  Button,
  Card,
  Checkbox,
  LinkRow,
  Muted,
  Notice,
  SectionTitle,
  SwitchRow,
  TextField,
} from "./ui";
import { LocationSection, type LocationActions } from "./location-section";
import { Text } from "./text";

export type ProfileTarget = "questionnaire" | "photos" | "agent" | "area";

type Props = {
  data: SettingsData;
  onUpdate: (body: SettingsUpdateRequest) => Promise<SettingsResponse>;
  /** 規約などを、アプリの中のブラウザ（アプリ用の表示）で開く */
  onOpenPage: (page: AppWebPage) => void;
  /** プロフィールの変更の画面を開く（質問票・写真・あなたのAI・お住まいの地域） */
  onOpenProfile: (target: ProfileTarget) => void;
  onSignOut: () => void;
  /** すべての端末からログアウトする（設計判断 238）。できなかったら false */
  onSignOutEverywhere: () => Promise<boolean>;
  /** 退会する（終わるとログアウトし、ログインの画面に移る）。理由と一言は任意（設計判断 94） */
  onDelete: (reasons: WithdrawalReason[], comment: string) => Promise<void>;
  /**
   * 退会の手前の画面で選ばれたものを数える（利用者と結び付けない。設計判断 125）。
   * 数えられなくても、選んだ操作は止めない
   */
  onRecordChoice: (choice: WithdrawalChoice) => Promise<void>;
  /**
   * メールアドレスの変更の確認のメールを送る（設計判断 82）。送れなかったら理由の文言の例外を投げる。
   * ログインし直してもらうときは "relogin" を返す（設計判断 238）
   */
  onChangeEmail: (email: string) => Promise<"sent" | "relogin">;
  /**
   * メールアドレスの登録の画面を開く（設計判断 211）。LINE・X などのログインで、メールアドレスがまだない人に出す。
   * 渡さなければ欄を出さない
   */
  onRegisterEmail?: (() => void) | null;
  /**
   * Google Play の定期購入の管理の画面を開く（設計判断 106）。この端末の Google アカウントで定期購入を
   * 持っているときだけ渡す
   */
  onManageSubscription?: (() => void) | null;
  /** 位置情報の操作（設計判断 118。画面が API と端末の位置情報をつなぐ）。渡さなければ欄を出さない */
  location?: LocationActions | null;
  /** 「ブロック・非表示にした人」の画面を開く（設計判断 182）。渡さなければ欄を出さない */
  onOpenBlocks?: (() => void) | null;
  /** 「知り合いを避ける」の画面を開く（設計判断 207）。渡さなければ欄を出さない */
  onOpenAcquaintances?: (() => void) | null;
  /** 「あなたのAIの約束」の画面を開く（設計判断 250）。渡さなければ行を出さない */
  onOpenPromise?: (() => void) | null;
};

/** 保存できなかったときの文言を出す節 */
type ErrorSection = "main" | "research" | "aiChat";

const PAGES: { page: AppWebPage; label: string }[] = [
  { page: PATHS.terms, label: "利用規約" },
  { page: PATHS.privacy, label: "プライバシーポリシー" },
  { page: PATHS.about, label: "運営者情報" },
  { page: PATHS.contact, label: "お問い合わせ" },
  { page: PATHS.safety, label: "安全への取り組み" },
];

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/** API が返した状態（文字列）を、知っている値のときだけ使う */
function toStatus(value: string, fallback: ProfileStatus): ProfileStatus {
  return Object.prototype.hasOwnProperty.call(PROFILE_STATUS_LABELS, value)
    ? (value as ProfileStatus)
    : fallback;
}

/**
 * 設定の中身（Web の apps/web/src/app/(app)/settings と同じ項目と文言）。データを受け取って描くだけ。
 * Web の有料会員の申し込みとお支払いの管理は出さない（ストアの決まり。設計判断 70）。Google Play で
 * 申し込んだ人には、Google Play の定期購入の管理の画面への入口だけを出す（設計判断 106）
 */
export function SettingsView({
  data,
  onUpdate,
  onOpenPage,
  onOpenProfile,
  onSignOut,
  onSignOutEverywhere,
  onDelete,
  onRecordChoice,
  onChangeEmail,
  onRegisterEmail = null,
  onManageSubscription = null,
  location = null,
  onOpenBlocks = null,
  onOpenAcquaintances = null,
  onOpenPromise = null,
}: Props) {
  const styles = useStyles();
  const [notify, setNotify] = useState(data.emailNotifications);
  const [push, setPush] = useState(data.pushNotifications);
  const [listed, setListed] = useState(data.discoverable);
  const [auto, setAuto] = useState(data.autoMatching);
  const [research, setResearch] = useState(data.researchParticipation);
  const [aiChatOpen, setAiChatOpen] = useState(data.aiChatOpen);
  const [status, setStatus] = useState(data.status);
  const [busy, setBusy] = useState(false);
  // 保存できなかったときの文言は、切り替えた行のある節に出す（研究・分析と AIとの会話は別の節。設計判断 147・190）
  const [error, setError] = useState<{ section: ErrorSection; message: string } | null>(null);
  const paused = status === "paused";
  // 退会の手前の画面に並べる選択肢（設計判断 125。Web の設定と同じ条件）
  const withdrawal = withdrawalOptions({
    canPause: data.canPause,
    paused,
    membership: data.membership,
  });

  /** 退会の手前の画面で「お相手探しをお休みする」を選んだとき（失敗したら理由の文言の例外を投げる） */
  async function pauseFromWithdrawal() {
    const result = await onUpdate({ agentPaused: true });
    setStatus((current) => toStatus(result.status, current));
  }

  async function update(body: SettingsUpdateRequest) {
    // 押した直後に表示を切り替え、保存に失敗したら元に戻す
    const previous = { notify, push, listed, auto, research, aiChatOpen, status };
    if (body.emailNotifications !== undefined) setNotify(body.emailNotifications);
    if (body.pushNotifications !== undefined) setPush(body.pushNotifications);
    if (body.discoverable !== undefined) setListed(body.discoverable);
    if (body.autoMatching !== undefined) setAuto(body.autoMatching);
    if (body.researchParticipation !== undefined) setResearch(body.researchParticipation);
    if (body.aiChatOpen !== undefined) setAiChatOpen(body.aiChatOpen);
    if (body.agentPaused !== undefined) setStatus(body.agentPaused ? "paused" : "active");
    setBusy(true);
    setError(null);
    try {
      const result = await onUpdate(body);
      setNotify(result.emailNotifications);
      setPush(result.pushNotifications);
      setListed(result.discoverable);
      setAuto(result.autoMatching);
      setResearch(result.researchParticipation);
      setAiChatOpen(result.aiChatOpen);
      setStatus((current) => toStatus(result.status, current));
    } catch (e) {
      setNotify(previous.notify);
      setPush(previous.push);
      setListed(previous.listed);
      setAuto(previous.auto);
      setResearch(previous.research);
      setAiChatOpen(previous.aiChatOpen);
      setStatus(previous.status);
      setError({
        section:
          body.researchParticipation !== undefined
            ? "research"
            : body.aiChatOpen !== undefined
              ? "aiChat"
              : "main",
        message: messageOf(e, "保存できませんでした。"),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.stack}>
      {data.blocked ? (
        <Notice tone="danger" title="現在、このアカウントはご利用いただけません" />
      ) : null}

      <Card>
        <View style={styles.item}>
          <Muted>ログイン中のメールアドレス</Muted>
          <Text style={styles.value}>{data.email ?? "未登録"}</Text>
        </View>
        <View style={styles.item}>
          <Muted>状態</Muted>
          <Text style={styles.value}>{PROFILE_STATUS_LABELS[status]}</Text>
        </View>
      </Card>

      {data.blocked ? null : data.email ? (
        <View style={styles.section}>
          <SectionTitle>{EMAIL_CHANGE_TEXT.title}</SectionTitle>
          <EmailChange
            currentEmail={data.email}
            pendingEmail={data.pendingEmail}
            onChange={onChangeEmail}
            onRelogin={onSignOut}
          />
        </View>
      ) : onRegisterEmail ? (
        // LINE・X などのログインで、メールアドレスがまだない人（設計判断 211）
        <View style={styles.section}>
          <SectionTitle>{EMAIL_REGISTRATION_TEXT.title}</SectionTitle>
          <Muted>お知らせを受け取るメールアドレスを登録してください。</Muted>
          <Button variant="secondary" onPress={onRegisterEmail}>
            メールアドレスの登録へ
          </Button>
        </View>
      ) : null}

      {data.location && location && !data.blocked ? (
        <View style={styles.section}>
          <SectionTitle>位置情報（おおよその場所）</SectionTitle>
          <LocationSection initial={data.location} actions={location} />
        </View>
      ) : null}

      {data.blocked ? null : (
        <View style={styles.section}>
          <SectionTitle>通知とお相手探し</SectionTitle>
          <Card>
            <SwitchRow
              label="メール通知"
              description="AIマッチングの始まりと、AIどうしの会話の終わり、返事の期限、本マッチング、メッセージなどをメールでお知らせします。"
              value={notify}
              disabled={busy}
              onValueChange={(value) => void update({ emailNotifications: value })}
            />
            <View style={styles.divider} />
            <SwitchRow
              label="プッシュ通知"
              description="AIマッチングの始まりと、AIどうしの会話の進み具合（1日1通まで）・終わり、返事の期限、メッセージなどを、このアプリの通知でお知らせします（端末の設定で通知を許可したときだけ届きます）。"
              value={push}
              disabled={busy}
              onValueChange={(value) => void update({ pushNotifications: value })}
            />
            <View style={styles.divider} />
            <SwitchRow
              label="お相手探しをお休みする"
              description="お休み中は、あなたのAIが新しいお相手と話しません。"
              value={paused}
              disabled={busy || !data.canPause}
              onValueChange={(value) => void update({ agentPaused: value })}
            />
            <View style={styles.divider} />
            {/* お休み（新しいことを全部止める）とは別の設定。お休みの間に切り替えた分は、再開してから効く（設計判断 197） */}
            <SwitchRow
              label={AUTO_MATCHING_TEXT.settingLabel}
              description={AUTO_MATCHING_TEXT.settingDescription}
              value={auto}
              disabled={busy || !data.canPause}
              onValueChange={(value) => void update({ autoMatching: value })}
            />
            <View style={styles.divider} />
            <SwitchRow
              label={DISCOVER_TEXT.settingLabel}
              description={DISCOVER_TEXT.settingDescription}
              value={listed}
              disabled={busy || !data.canPause}
              onValueChange={(value) => void update({ discoverable: value })}
            />
          </Card>
          {error?.section === "main" ? <Notice tone="danger">{error.message}</Notice> : null}
        </View>
      )}

      {data.aiChatEnabled && data.canPause && !data.blocked ? (
        // AIとの会話（設計判断 190）：運営が使えるようにしている間だけ出す（Web の設定と同じ）
        <View style={styles.section}>
          <SectionTitle>{AI_CHAT_TEXT.settingTitle}</SectionTitle>
          <Card>
            <SwitchRow
              label={AI_CHAT_TEXT.settingLabel}
              description={AI_CHAT_TEXT.settingDescription}
              value={aiChatOpen}
              disabled={busy}
              onValueChange={(value) => void update({ aiChatOpen: value })}
            />
          </Card>
          {error?.section === "aiChat" ? <Notice tone="danger">{error.message}</Notice> : null}
        </View>
      ) : null}

      {onOpenAcquaintances && !data.blocked ? (
        // 知り合いを避ける（設計判断 207）。審査待ちなど、使い始める前から登録できるよう、
        // お休みできるかどうかによらず出す（Web の設定と同じ）
        <View style={styles.section}>
          <SectionTitle>{ACQUAINTANCE_TEXT.title}</SectionTitle>
          <Card>
            <LinkRow label={ACQUAINTANCE_TEXT.settingsLink} onPress={onOpenAcquaintances} />
          </Card>
          <Muted>{ACQUAINTANCE_TEXT.settingsDescription}</Muted>
        </View>
      ) : null}

      {onOpenBlocks && data.canPause && !data.blocked ? (
        // ブロックの解除と、さがすで非表示にした人を戻す（設計判断 182。Web の設定と同じ条件）
        <View style={styles.section}>
          <SectionTitle>ブロックと非表示</SectionTitle>
          <Card>
            <LinkRow label={BLOCK_LIST_TEXT.title} onPress={onOpenBlocks} />
          </Card>
          <Muted>{BLOCK_LIST_TEXT.settingsDescription}</Muted>
        </View>
      ) : null}

      {data.blocked ? null : (
        <View style={styles.section}>
          <SectionTitle>{RESEARCH_TEXT.sectionTitle}</SectionTitle>
          <Card>
            <SwitchRow
              label={RESEARCH_TEXT.settingLabel}
              description={RESEARCH_TEXT.settingDescription}
              value={research}
              disabled={busy}
              onValueChange={(value) => void update({ researchParticipation: value })}
            />
            <View style={styles.divider} />
            <LinkRow label={RESEARCH_TEXT.policyLink} onPress={() => onOpenPage(PATHS.privacy)} />
          </Card>
          <Muted>{RESEARCH_TEXT.settingNote}</Muted>
          {error?.section === "research" ? <Notice tone="danger">{error.message}</Notice> : null}
        </View>
      )}

      {data.inService && !data.blocked ? (
        <View style={styles.section}>
          <SectionTitle>プロフィール</SectionTitle>
          <Card>
            <LinkRow
              label="プロフィール（質問票）と写真の編集"
              onPress={() => onOpenProfile("questionnaire")}
            />
            <View style={styles.divider} />
            <LinkRow label="写真の追加・削除" onPress={() => onOpenProfile("photos")} />
            {data.canOpenAgent ? (
              <>
                <View style={styles.divider} />
                <LinkRow
                  label="あなたのAIの確認・作り直し"
                  onPress={() => onOpenProfile("agent")}
                />
              </>
            ) : null}
            {onOpenPromise ? (
              <>
                <View style={styles.divider} />
                <LinkRow label={AI_PROMISE_TEXT.link} onPress={onOpenPromise} />
              </>
            ) : null}
            <View style={styles.divider} />
            <LinkRow label="お住まいの地域" onPress={() => onOpenProfile("area")} />
          </Card>
        </View>
      ) : null}

      {onManageSubscription ? (
        <View style={styles.section}>
          <SectionTitle>有料会員</SectionTitle>
          <Card>
            <LinkRow label="Google Play の定期購入を管理" onPress={onManageSubscription} />
          </Card>
          <Text style={styles.body}>
            解約やお支払い方法の変更は、Google Play の「定期購入」の画面でできます。
          </Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <SectionTitle>規約とお問い合わせ</SectionTitle>
        <Card>
          {PAGES.map(({ page, label }, index) => (
            <View key={page}>
              {index > 0 ? <View style={styles.divider} /> : null}
              <LinkRow label={label} onPress={() => onOpenPage(page)} />
            </View>
          ))}
        </Card>
      </View>

      <Button variant="secondary" onPress={onSignOut}>
        ログアウト
      </Button>
      <SignOutEverywhere onSubmit={onSignOutEverywhere} />

      {data.blocked ? null : (
        <View style={styles.section}>
          <SectionTitle>退会</SectionTitle>
          <DeleteAccount
            options={withdrawal}
            membership={data.membership}
            refund={data.refund}
            onOpenContact={() => onOpenPage(PATHS.contact)}
            onPause={pauseFromWithdrawal}
            onRecordChoice={onRecordChoice}
            onManageSubscription={onManageSubscription}
            onDelete={onDelete}
          />
        </View>
      )}
    </View>
  );
}

type DeleteStep = "closed" | "choose" | "confirm";

/** 退会の手前の画面の選択肢。3つは同じ大きさ・同じ見た目で並べる（どれかを目立たせない。設計判断 125） */
function ChoiceOption({
  choice,
  disabled,
  onPress,
}: {
  choice: WithdrawalChoice;
  disabled: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const text = WITHDRAWAL_CHOICE_TEXT.options[choice];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text.label}
      accessibilityHint={text.description}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.option, (pressed || disabled) && styles.optionDimmed]}
    >
      <Text style={styles.strong}>{text.label}</Text>
      <Muted>{text.description}</Muted>
    </Pressable>
  );
}

/**
 * 退会（Web の delete-account.tsx と同じ流れ・説明・確かめ方）。「退会の手続きへ」を押すと、まず
 * 「お相手探しをお休みする」「有料会員だけやめる」「退会する」を選ぶ1画面を出し、「退会する」を選ぶと確認へ進む
 * （設計判断 125）。お休みも有料会員だけやめるも使えない人には、選ぶ画面を出さずに確認へ進む。
 * 有料会員だけやめる：Google Play で申し込んだ人は Google Play の定期購入の画面へ。Web（Stripe）で申し込んだ人には、
 * アプリから Web の支払いの画面を開かず（設計判断 70）、Web のマイページで解約できることを文で案内する
 */
function DeleteAccount({
  options,
  membership,
  refund,
  onOpenContact,
  onPause,
  onRecordChoice,
  onManageSubscription,
  onDelete,
}: {
  options: WithdrawalChoice[];
  membership: MembershipProvider | null;
  /** 3・6・12か月のプランの期間の途中なら、返金の目安と請求の仕方（設計判断 133） */
  refund: WithdrawalRefundNotice | null;
  /** お問い合わせのページを開く（返金の請求。規約などと同じく、アプリ用の表示で開く） */
  onOpenContact: () => void;
  onPause: () => Promise<void>;
  onRecordChoice: (choice: WithdrawalChoice) => Promise<void>;
  onManageSubscription: (() => void) | null;
  onDelete: (reasons: WithdrawalReason[], comment: string) => Promise<void>;
}) {
  const styles = useStyles();
  const [step, setStep] = useState<DeleteStep>("closed");
  const [notice, setNotice] = useState<string | null>(null);
  const [membershipNote, setMembershipNote] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reasons, setReasons] = useState<WithdrawalReason[]>([]);
  const [comment, setComment] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function record(choice: WithdrawalChoice) {
    onRecordChoice(choice).catch(() => undefined);
  }

  function start() {
    setNotice(null);
    setMembershipNote(null);
    setChoiceError(null);
    setStep(needsWithdrawalChoice(options) ? "choose" : "confirm");
  }

  async function pause() {
    setChoosing(true);
    setChoiceError(null);
    try {
      await onPause();
      record("pause");
      setNotice(WITHDRAWAL_CHOICE_TEXT.paused);
      setStep("closed");
    } catch (e) {
      setChoiceError(messageOf(e, "お休みにできませんでした。"));
    } finally {
      setChoosing(false);
    }
  }

  function endMembership() {
    record("end_membership");
    if (membership === "google_play") {
      setMembershipNote(WITHDRAWAL_CHOICE_TEXT.membership.googlePlay);
      onManageSubscription?.();
      return;
    }
    setMembershipNote(WITHDRAWAL_CHOICE_TEXT.membership.stripeInApp);
  }

  function chooseWithdraw() {
    record("withdraw");
    setStep("confirm");
  }

  async function submit() {
    if (!acknowledged) return;
    setPending(true);
    setError(null);
    try {
      await onDelete(reasons, comment);
    } catch (e) {
      setError(messageOf(e, "退会の手続きができませんでした。"));
      setPending(false);
    }
  }

  if (step === "closed") {
    return (
      <View style={styles.section}>
        {notice ? <Notice tone="ok">{notice}</Notice> : null}
        <Button variant="text" onPress={start}>
          退会の手続きへ
        </Button>
      </View>
    );
  }

  if (step === "choose") {
    const actions: Record<WithdrawalChoice, () => void> = {
      pause: () => void pause(),
      end_membership: endMembership,
      withdraw: chooseWithdraw,
    };
    return (
      <Card>
        <Text style={styles.heading}>{WITHDRAWAL_CHOICE_TEXT.title}</Text>
        <Muted>{WITHDRAWAL_CHOICE_TEXT.lead}</Muted>
        {options.map((choice) => (
          <ChoiceOption
            key={choice}
            choice={choice}
            disabled={choosing}
            onPress={actions[choice]}
          />
        ))}
        {membershipNote ? <Notice tone="info">{membershipNote}</Notice> : null}
        {choiceError ? <Notice tone="danger">{choiceError}</Notice> : null}
        <Button variant="text" disabled={choosing} onPress={() => setStep("closed")}>
          {WITHDRAWAL_CHOICE_TEXT.cancel}
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <Text style={styles.strong}>退会すると、次の情報を削除し、ログインできなくなります。</Text>
      <View>
        {[
          "プロフィールと質問票の回答",
          "あなたのAI（自己紹介と話し方の設定）",
          "プロフィール写真",
        ].map((item) => (
          <Text key={item} style={styles.body}>
            ・{item}
          </Text>
        ))}
      </View>
      <Muted>
        年齢確認の審査記録（書類の種類・審査日時）は、法令への対応のため残ります。書類の画像は残りません。
      </Muted>
      {refund ? (
        <View style={styles.section}>
          <Notice title={refund.title}>{refund.text}</Notice>
          <Button variant="text" onPress={onOpenContact}>
            お問い合わせフォームを開く
          </Button>
        </View>
      ) : null}
      <Text style={styles.strong}>よければ、退会の理由を教えてください（任意）</Text>
      <Muted>あなたと結び付けずに残し、Sakini をよくするのに使います。</Muted>
      {WITHDRAWAL_REASONS.map((r) => (
        <Checkbox
          key={r.value}
          tone="brand"
          label={r.label}
          checked={reasons.includes(r.value)}
          onChange={(checked) =>
            setReasons((prev) => (checked ? [...prev, r.value] : prev.filter((v) => v !== r.value)))
          }
        />
      ))}
      <TextField
        label="ひとこと（任意。500文字まで）"
        value={comment}
        onChangeText={setComment}
        maxLength={500}
        multiline
      />
      <Checkbox
        label="退会すると元に戻せないことを理解しました"
        checked={acknowledged}
        onChange={setAcknowledged}
      />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button
        variant="danger"
        disabled={!acknowledged}
        loading={pending}
        onPress={() => void submit()}
      >
        退会する
      </Button>
      <Button
        variant="text"
        disabled={pending}
        onPress={() => {
          setStep("closed");
          setAcknowledged(false);
          setError(null);
        }}
      >
        やめる
      </Button>
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.xl },
  section: { gap: space.md },
  item: { gap: 2 },
  value: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  strong: { color: colors.ink, fontSize: font.body, fontWeight: "700", lineHeight: 22 },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  heading: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  option: {
    minHeight: 88,
    justifyContent: "center",
    gap: space.xs,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  optionDimmed: { opacity: 0.6 },
}));
