import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  DISCOVER_TEXT,
  EMAIL_CHANGE_TEXT,
  PATHS,
  PROFILE_STATUS_LABELS,
  WITHDRAWAL_REASONS,
  type AppWebPage,
  type ProfileStatus,
  type SettingsResponse,
  type SettingsUpdateRequest,
  type WithdrawalReason,
} from "@sakini/shared";
import type { SettingsData } from "@/lib/settings";
import { font, makeStyles, space } from "@/theme";
import { EmailChange } from "./email-change";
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
  /** 退会する（終わるとログアウトし、ログインの画面に移る）。理由と一言は任意（設計判断 94） */
  onDelete: (reasons: WithdrawalReason[], comment: string) => Promise<void>;
  /** メールアドレスの変更の確認のメールを送る（設計判断 82）。送れなかったら理由の文言の例外を投げる */
  onChangeEmail: (email: string) => Promise<void>;
  /**
   * Google Play の定期購入の管理の画面を開く（設計判断 106）。この端末の Google アカウントで定期購入を
   * 持っているときだけ渡す
   */
  onManageSubscription?: (() => void) | null;
  /** 位置情報の操作（設計判断 118。画面が API と端末の位置情報をつなぐ）。渡さなければ欄を出さない */
  location?: LocationActions | null;
};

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
  onDelete,
  onChangeEmail,
  onManageSubscription = null,
  location = null,
}: Props) {
  const styles = useStyles();
  const [notify, setNotify] = useState(data.emailNotifications);
  const [push, setPush] = useState(data.pushNotifications);
  const [listed, setListed] = useState(data.discoverable);
  const [status, setStatus] = useState(data.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paused = status === "paused";

  async function update(body: SettingsUpdateRequest) {
    // 押した直後に表示を切り替え、保存に失敗したら元に戻す
    const previous = { notify, push, listed, status };
    if (body.emailNotifications !== undefined) setNotify(body.emailNotifications);
    if (body.pushNotifications !== undefined) setPush(body.pushNotifications);
    if (body.discoverable !== undefined) setListed(body.discoverable);
    if (body.agentPaused !== undefined) setStatus(body.agentPaused ? "paused" : "active");
    setBusy(true);
    setError(null);
    try {
      const result = await onUpdate(body);
      setNotify(result.emailNotifications);
      setPush(result.pushNotifications);
      setListed(result.discoverable);
      setStatus((current) => toStatus(result.status, current));
    } catch (e) {
      setNotify(previous.notify);
      setPush(previous.push);
      setListed(previous.listed);
      setStatus(previous.status);
      setError(messageOf(e, "保存できませんでした。"));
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
          <Text style={styles.value}>{data.email ?? "—"}</Text>
        </View>
        <View style={styles.item}>
          <Muted>状態</Muted>
          <Text style={styles.value}>{PROFILE_STATUS_LABELS[status]}</Text>
        </View>
      </Card>

      {data.blocked ? null : (
        <View style={styles.section}>
          <SectionTitle>{EMAIL_CHANGE_TEXT.title}</SectionTitle>
          <EmailChange
            currentEmail={data.email}
            pendingEmail={data.pendingEmail}
            onChange={onChangeEmail}
          />
        </View>
      )}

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
              description="AIマッチング、本マッチング、メッセージをメールでお知らせします。"
              value={notify}
              disabled={busy}
              onValueChange={(value) => void update({ emailNotifications: value })}
            />
            <View style={styles.divider} />
            <SwitchRow
              label="プッシュ通知"
              description="AIマッチングとメッセージを、このアプリの通知でお知らせします（端末の設定で通知を許可したときだけ届きます）。"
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
            <SwitchRow
              label={DISCOVER_TEXT.settingLabel}
              description={DISCOVER_TEXT.settingDescription}
              value={listed}
              disabled={busy || !data.canPause}
              onValueChange={(value) => void update({ discoverable: value })}
            />
          </Card>
          {error ? <Notice tone="danger">{error}</Notice> : null}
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

      {data.blocked ? null : (
        <View style={styles.section}>
          <SectionTitle>退会</SectionTitle>
          <DeleteAccount onDelete={onDelete} />
        </View>
      )}
    </View>
  );
}

/** 退会（Web の delete-account.tsx と同じ説明と確かめ方） */
function DeleteAccount({
  onDelete,
}: {
  onDelete: (reasons: WithdrawalReason[], comment: string) => Promise<void>;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reasons, setReasons] = useState<WithdrawalReason[]>([]);
  const [comment, setComment] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  if (!open) {
    return (
      <Button variant="text" onPress={() => setOpen(true)}>
        退会の手続きへ
      </Button>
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
      <Text style={styles.strong}>よければ、退会の理由を教えてください（任意）</Text>
      <Muted>
        あなたと結び付けずに残し、Sakini
        をよくするのに使います。お休みしたいだけなら、「お相手探しをお休みする」も使えます。
      </Muted>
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
          setOpen(false);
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
}));
