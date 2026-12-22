import { useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  BLOCK_LIST_TEXT,
  DISCOVER_AGE_CHOICES,
  DISCOVER_TEXT,
  PREFECTURES,
  isPrefectureCode,
  type DiscoverBonusResponse,
  type DiscoverItem,
  type DiscoverQuery,
  type DiscoverResponse,
  type PickItem,
} from "@sakini/shared";
import { font, makeStyles, radius, space } from "@/theme";
import { LoginBonusNotice } from "./login-bonus";
import { RiseIn } from "./motion";
import { SafetyActions, type ReportInput } from "./safety-actions";
import { SelectField, type SelectOption } from "./select-field";
import { Button, Card, Field, Muted, Notice, SectionTitle, TextLink } from "./ui";
import { PhotoPlaceholder } from "./photo";
import { Text } from "./text";

type Props = {
  data: DiscoverResponse;
  picks: PickItem[];
  /** いまの絞り込み（絞り込みの欄の最初の値） */
  query: DiscoverQuery;
  /** 一覧の読み込み中（絞り込み・もっと見る） */
  loading: boolean;
  /** 絞り込み・もっと見るで読み込めなかったときの文言 */
  error: string | null;
  /** 開いたときにログインボーナスがたまったら、その結果（設計判断 123） */
  bonusGranted?: DiscoverBonusResponse | null;
  onApply: (query: DiscoverQuery) => void;
  onMore: () => void;
  /** お相手を選ぶ。選べなかったら投げる（ApiError なら、その文言を出す） */
  onPick: (item: DiscoverItem) => Promise<void>;
  /** さがすで非表示にする・元に戻す（設計判断 182）。できなかったら投げる */
  onHide: (item: DiscoverItem) => Promise<void>;
  onUnhide: (item: DiscoverItem) => Promise<void>;
  /** 通報する（block なら一緒にブロック）・ブロックする。できなかったら投げる */
  onReport: (item: DiscoverItem, input: ReportInput) => Promise<void>;
  onBlock: (item: DiscoverItem) => Promise<void>;
  onOpenSettings: () => void;
  /** AIマッチングしたお相手の画面を開く */
  onOpenProposal: (proposalId: string) => void;
};

const anyAge: SelectOption = { value: "", label: DISCOVER_TEXT.anyAge };
const MIN_AGE_OPTIONS: SelectOption[] = [
  anyAge,
  ...DISCOVER_AGE_CHOICES.map((age) => ({ value: String(age), label: `${age}歳から` })),
];
const MAX_AGE_OPTIONS: SelectOption[] = [
  anyAge,
  ...DISCOVER_AGE_CHOICES.map((age) => ({ value: String(age), label: `${age}歳まで` })),
];
const PREFECTURE_OPTIONS: SelectOption[] = [
  { value: "", label: DISCOVER_TEXT.anyPrefecture },
  ...PREFECTURES.map((p) => ({ value: p.code, label: p.name })),
];

function pickErrorText(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "選べませんでした。電波の良いところで、もう一度お試しください。";
}

/** 飾りの写真は読み上げない（名前を横に出すため。Android と iOS の両方） */
const HIDDEN = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

function initial(name: string): string {
  return name.slice(0, 1) || "？";
}

/**
 * さがす（設計判断 122。Web の /discover と同じ）。データを受け取って描くだけ（読み込みは画面がする）。
 * 写真は数十ピクセルにぼかした写しだけが届くので、画面ではさらにぼかして広げる。
 * カードから非表示・通報・ブロックができる（知り合いを見つけたとき。相手には伝わらない。設計判断 182）
 */
export function DiscoverView({
  data,
  picks,
  query,
  loading,
  error,
  bonusGranted = null,
  onApply,
  onMore,
  onPick,
  onHide,
  onUnhide,
  onReport,
  onBlock,
  onOpenSettings,
  onOpenProposal,
}: Props) {
  const styles = useStyles();
  const bonus = bonusGranted ? <LoginBonusNotice result={bonusGranted} /> : null;

  if (data.state !== "ready") {
    const toSettings = data.state === "not_listed" || data.state === "paused";
    return (
      <View style={styles.stack}>
        {bonus}
        <Card>
          <View style={styles.stateBox}>
            <Text style={styles.centerText}>{DISCOVER_TEXT.states[data.state]}</Text>
            {toSettings ? (
              <Button variant="secondary" onPress={onOpenSettings}>
                設定を開く
              </Button>
            ) : null}
          </View>
        </Card>
        {picks.length > 0 ? <PickList picks={picks} onOpenProposal={onOpenProposal} /> : null}
      </View>
    );
  }

  // 今日の人数を使い切ったら、ログインボーナスで選べる（設計判断 123）
  const canPick = data.picksLeft + data.bonusPicks > 0;
  return (
    <View style={styles.stack}>
      {bonus}
      <View style={styles.summary} accessibilityLiveRegion="polite">
        <Text style={styles.summaryTitle}>
          {data.picksLeft > 0
            ? DISCOVER_TEXT.picksLeft(data.picksLeft, data.dailyPicks)
            : data.bonusPicks > 0
              ? DISCOVER_TEXT.bonusOnly(data.bonusPicks)
              : DISCOVER_TEXT.noPicksLeft}
        </Text>
        {data.maxBonusPicks > 0 ? (
          <Muted>
            {data.bonusPicks > 0
              ? DISCOVER_TEXT.bonusLeft(data.bonusPicks, data.maxBonusPicks)
              : DISCOVER_TEXT.bonusNote(data.maxBonusPicks)}
          </Muted>
        ) : null}
        <Muted>{DISCOVER_TEXT.photoNote}</Muted>
      </View>

      <Filters initial={query} loading={loading} onApply={onApply} />
      {error ? <Notice tone="danger">{error}</Notice> : null}

      {data.items.length === 0 ? (
        <Card>
          <Text style={styles.centerText}>{DISCOVER_TEXT.empty}</Text>
        </Card>
      ) : (
        data.items.map((item, index) => (
          <RiseIn key={item.userId} delay={Math.min(index % 20, 5) * 90}>
            <DiscoverCard
              item={item}
              canPick={canPick}
              onPick={onPick}
              onHide={onHide}
              onUnhide={onUnhide}
              onReport={onReport}
              onBlock={onBlock}
            />
          </RiseIn>
        ))
      )}

      {data.nextPage !== null ? (
        <Button variant="secondary" loading={loading} onPress={onMore}>
          {DISCOVER_TEXT.more}
        </Button>
      ) : null}

      <PickList picks={picks} onOpenProposal={onOpenProposal} />
    </View>
  );
}

function Filters({
  initial,
  loading,
  onApply,
}: {
  initial: DiscoverQuery;
  loading: boolean;
  onApply: (query: DiscoverQuery) => void;
}) {
  const styles = useStyles();
  const [minAge, setMinAge] = useState(initial.minAge?.toString() ?? "");
  const [maxAge, setMaxAge] = useState(initial.maxAge?.toString() ?? "");
  const [prefecture, setPrefecture] = useState<string>(initial.prefecture ?? "");

  function apply() {
    onApply({
      ...(minAge ? { minAge: Number(minAge) } : {}),
      ...(maxAge ? { maxAge: Number(maxAge) } : {}),
      ...(isPrefectureCode(prefecture) ? { prefecture } : {}),
    });
  }

  return (
    <Card>
      <View style={styles.filters}>
        <View style={styles.row}>
          <View style={styles.half}>
            <Field label="年齢（下）">
              <SelectField
                label="年齢（下）"
                value={minAge}
                options={MIN_AGE_OPTIONS}
                onChange={setMinAge}
              />
            </Field>
          </View>
          <View style={styles.half}>
            <Field label="年齢（上）">
              <SelectField
                label="年齢（上）"
                value={maxAge}
                options={MAX_AGE_OPTIONS}
                onChange={setMaxAge}
              />
            </Field>
          </View>
        </View>
        <Field label="居住地">
          <SelectField
            label="居住地"
            value={prefecture}
            options={PREFECTURE_OPTIONS}
            onChange={setPrefecture}
          />
        </Field>
        <Button variant="secondary" loading={loading} onPress={apply}>
          {DISCOVER_TEXT.filter}
        </Button>
      </View>
    </Card>
  );
}

/** ぼかした写真（写真がなければ、頭文字の丸と「写真はまだありません」）。名前を横に出すので、読み上げでは飛ばす */
function BlurredPhoto({ uri, name }: { uri: string | null; name: string }) {
  const styles = useStyles();
  return (
    <View style={[styles.photoFrame, !uri && styles.photoFrameEmpty]} {...(uri ? HIDDEN : {})}>
      {uri ? (
        <Image
          testID="discover-photo"
          source={{ uri }}
          style={styles.photo}
          resizeMode="cover"
          blurRadius={12}
        />
      ) : (
        <PhotoPlaceholder name={name} />
      )}
    </View>
  );
}

/** カードの状態：shown 一覧に出ている／hidden 非表示にした（元に戻せる）／blocked ブロックした（設計判断 182） */
type CardStatus = "shown" | "hidden" | "blocked";

function DiscoverCard({
  item,
  canPick,
  onPick,
  onHide,
  onUnhide,
  onReport,
  onBlock,
}: {
  item: DiscoverItem;
  canPick: boolean;
  onPick: (item: DiscoverItem) => Promise<void>;
  onHide: (item: DiscoverItem) => Promise<void>;
  onUnhide: (item: DiscoverItem) => Promise<void>;
  onReport: (item: DiscoverItem, input: ReportInput) => Promise<void>;
  onBlock: (item: DiscoverItem) => Promise<void>;
}) {
  const styles = useStyles();
  const name = item.displayName ?? "お相手";
  const [status, setStatus] = useState<CardStatus>("shown");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [hidePending, setHidePending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** 非表示にする・元に戻す（確かめずにすぐ行い、元に戻せるようにする） */
  async function setHidden(hidden: boolean) {
    setHidePending(true);
    setError(null);
    try {
      await (hidden ? onHide(item) : onUnhide(item));
      setStatus(hidden ? "hidden" : "shown");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : BLOCK_LIST_TEXT.actionFailed);
    } finally {
      setHidePending(false);
    }
  }

  if (status !== "shown") {
    return (
      <View style={styles.collapsed} testID={`discover-card-${item.userId}`}>
        <Text style={styles.confirmText} accessibilityLiveRegion="polite">
          {status === "hidden" ? DISCOVER_TEXT.hidden(name) : DISCOVER_TEXT.blocked(name)}
        </Text>
        {status === "hidden" ? (
          <Button variant="secondary" loading={hidePending} onPress={() => void setHidden(false)}>
            {DISCOVER_TEXT.undoHide}
          </Button>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </View>
    );
  }

  async function pick() {
    setPending(true);
    setError(null);
    try {
      await onPick(item);
      setConfirming(false);
    } catch (e) {
      setError(pickErrorText(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <View style={styles.card} testID={`discover-card-${item.userId}`}>
      <View>
        <BlurredPhoto uri={item.photo} name={name} />
        <View style={styles.caption}>
          <Text style={styles.captionName} accessibilityRole="header">
            {name}
            {item.age !== null ? <Text style={styles.captionAge}>{`　${item.age}歳`}</Text> : null}
          </Text>
          {item.prefecture ? <Text style={styles.captionArea}>{item.prefecture}</Text> : null}
        </View>
      </View>
      <View style={styles.body}>
        {item.intro ? (
          <Text style={styles.intro} numberOfLines={3}>
            {item.intro}
          </Text>
        ) : null}
        {item.interests.length > 0 ? (
          <View style={styles.chips} accessibilityLabel={`趣味：${item.interests.join("、")}`}>
            {item.interests.slice(0, 5).map((label) => (
              <Text key={label} style={styles.chip}>
                {label}
              </Text>
            ))}
          </View>
        ) : null}
        {item.priorities.length > 0 ? (
          <Muted>{`大切にしていること：${item.priorities.join("・")}`}</Muted>
        ) : null}
        {item.marriageIntent ? <Muted>{`結婚：${item.marriageIntent}`}</Muted> : null}

        {item.picked ? (
          <Text style={styles.picked}>{`✦ ${DISCOVER_TEXT.picked}`}</Text>
        ) : confirming ? (
          <View style={styles.confirm}>
            <Text style={styles.confirmText}>{DISCOVER_TEXT.confirm(name)}</Text>
            <Button loading={pending} onPress={() => void pick()}>
              {DISCOVER_TEXT.confirmSubmit}
            </Button>
            <Button variant="text" disabled={pending} onPress={() => setConfirming(false)}>
              {DISCOVER_TEXT.cancel}
            </Button>
          </View>
        ) : (
          <Button variant="secondary" disabled={!canPick} onPress={() => setConfirming(true)}>
            {DISCOVER_TEXT.pick}
          </Button>
        )}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <View style={styles.safety}>
          <SafetyActions
            counterpartName={name}
            context="discover"
            onReport={(input) => onReport(item, input)}
            onBlock={() => onBlock(item)}
            onDone={({ blocked }) => {
              if (blocked) setStatus("blocked");
            }}
            leading={
              <TextLink
                label={DISCOVER_TEXT.hide}
                disabled={hidePending}
                onPress={() => void setHidden(true)}
              />
            }
          />
        </View>
      </View>
    </View>
  );
}

/** 小さな丸い、ぼかした写真（選んだお相手の一覧） */
function BlurredAvatar({ uri, name }: { uri: string | null; name: string }) {
  const styles = useStyles();
  return (
    <View style={styles.avatar} {...HIDDEN}>
      {uri ? (
        <Image source={{ uri }} style={styles.avatarImage} resizeMode="cover" blurRadius={6} />
      ) : (
        <View style={[styles.fill, styles.placeholder]}>
          <Text style={styles.avatarInitial}>{initial(name)}</Text>
        </View>
      )}
    </View>
  );
}

function PickList({
  picks,
  onOpenProposal,
}: {
  picks: PickItem[];
  onOpenProposal: (proposalId: string) => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <SectionTitle>{DISCOVER_TEXT.picksTitle}</SectionTitle>
      {picks.length === 0 ? (
        <Muted>{DISCOVER_TEXT.picksEmpty}</Muted>
      ) : (
        <Card>
          {picks.map((pick, index) => {
            const name = pick.displayName ?? "お相手";
            const title = pick.age !== null ? `${name}　${pick.age}歳` : name;
            const { proposalId } = pick;
            const content = (
              <>
                <BlurredAvatar uri={pick.photo} name={name} />
                <View style={styles.pickText}>
                  <Text style={styles.pickName} numberOfLines={1}>
                    {title}
                  </Text>
                  {proposalId ? (
                    <Text style={styles.matched}>{DISCOVER_TEXT.matched}</Text>
                  ) : (
                    <Muted>{DISCOVER_TEXT.pickStatus[pick.status]}</Muted>
                  )}
                </View>
                {proposalId ? <Text style={styles.chevron}>›</Text> : null}
              </>
            );
            return (
              <View key={pick.id}>
                {index > 0 ? <View style={styles.divider} /> : null}
                {proposalId ? (
                  // AIマッチングしたお相手は、お相手の画面へ進める
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`${title}　${DISCOVER_TEXT.matched}`}
                    onPress={() => onOpenProposal(proposalId)}
                    style={({ pressed }) => [styles.pickRow, pressed && styles.pressed]}
                  >
                    {content}
                  </Pressable>
                ) : (
                  <View style={styles.pickRow}>{content}</View>
                )}
              </View>
            );
          })}
        </Card>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  section: { gap: space.sm },
  stateBox: { gap: space.md },
  centerText: { color: colors.ink, fontSize: font.body, textAlign: "center", lineHeight: 22 },
  summary: { gap: space.xs },
  summaryTitle: { color: colors.ink, fontSize: font.body, fontWeight: "800" },
  filters: { gap: space.md },
  row: { flexDirection: "row", gap: space.md },
  half: { flex: 1 },
  card: {
    overflow: "hidden",
    borderRadius: radius.card,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
  },
  photoFrame: {
    width: "100%",
    aspectRatio: 4 / 5,
    overflow: "hidden",
    backgroundColor: colors.line,
  },
  // 写真がないときは、空いた場所を大きく取らない
  photoFrameEmpty: { aspectRatio: 4 / 3 },
  // ふちのぼけが見えないよう、少し大きく広げる
  photo: { width: "100%", height: "100%", transform: [{ scale: 1.1 }] },
  fill: { width: "100%", height: "100%" },
  placeholder: { backgroundColor: colors.brand, alignItems: "center", justifyContent: "center" },
  caption: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.md,
    // 写真の明るさによらず、白い文字が読めるように（お相手の一覧のカードと同じ）
    backgroundColor: "rgba(44,49,53,0.45)",
  },
  captionName: { color: colors.white, fontSize: 22, fontWeight: "800" },
  captionAge: { color: colors.white, fontSize: 17, fontWeight: "700" },
  captionArea: { color: colors.white, fontSize: font.small, opacity: 0.9 },
  body: { padding: space.lg, gap: space.md },
  intro: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    color: colors.brandStrong,
    backgroundColor: colors.brandSoft,
    fontSize: 12,
    fontWeight: "700",
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 2,
    overflow: "hidden",
  },
  picked: {
    color: colors.brandStrong,
    backgroundColor: colors.brandSoft,
    fontSize: font.small,
    fontWeight: "800",
    textAlign: "center",
    borderRadius: radius.pill,
    paddingVertical: space.md,
    overflow: "hidden",
  },
  confirm: {
    gap: space.sm,
    borderRadius: radius.lg,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.md,
  },
  confirmText: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
  // 非表示・ブロックしたあとのカード（写真と紹介を畳み、元に戻すだけを出す）
  collapsed: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.card,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
  },
  safety: {
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: space.md,
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  pickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
  },
  pressed: { opacity: 0.6 },
  avatar: { width: 48, height: 48, borderRadius: 24, overflow: "hidden" },
  avatarImage: { width: "100%", height: "100%", transform: [{ scale: 1.25 }] },
  avatarInitial: { color: colors.white, fontSize: 20, fontWeight: "800" },
  pickText: { flex: 1, gap: 2 },
  pickName: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  matched: { color: colors.brandStrong, fontSize: font.small, fontWeight: "800" },
  chevron: { color: colors.muted, fontSize: 22 },
}));
