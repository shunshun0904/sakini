import { ApiError } from "@sakini/api-client";
import {
  LOCATION_RETENTION_DAYS,
  MAX_DISTANCE_OPTIONS,
  locationConsentPoints,
  maxDistanceLabel,
  type LocationStatus,
} from "@sakini/shared";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { formatDateTime } from "@/lib/format";
import { LocationFailureError } from "@/lib/location";
import { font, makeStyles, space } from "@/theme";
import { Text } from "./text";
import { Button, Card, Muted, Notice, RadioRow } from "./ui";

/** 位置情報の操作（画面が API と端末の位置情報をつなぐ。テストではまねる） */
export type LocationActions = {
  /** 説明に同意したあと：許可を求め（まだなら）、今の場所を送って使い始める */
  start: () => Promise<LocationStatus>;
  /** 今の場所に更新する */
  refresh: () => Promise<LocationStatus>;
  /** お相手の距離の条件を変える（null はこだわらない） */
  choose: (maxDistanceKm: number | null) => Promise<LocationStatus>;
  /** やめる（場所と条件、過去の提案の目安を消す） */
  stop: () => Promise<LocationStatus>;
  /** 端末の位置情報の許可が取り消されているか */
  isDenied: () => Promise<boolean>;
  /** 端末の設定（このアプリの許可）を開く */
  openSettings: () => void;
};

/** 使い始める前の説明（Web と同じ文言。@sakini/shared） */
const CONSENT_POINTS = locationConsentPoints("app");

function messageOf(e: unknown): string {
  if (e instanceof LocationFailureError || e instanceof ApiError) return e.message;
  return "保存できませんでした。時間をおいてお試しください。";
}

/**
 * 設定の「位置情報（おおよその場所）」（設計判断 118。Web の settings/location-settings.tsx と同じ）。
 * 既定はオフ。アプリの中で説明を読み、「同意して位置情報を使う」を押したときだけ、端末に許可を求める
 * （Google Play の目立つ開示と同意。docs/location.md）
 */
export function LocationSection({
  initial,
  actions,
}: {
  initial: LocationStatus;
  actions: LocationActions;
}) {
  const styles = useStyles();
  const [status, setStatus] = useState(initial);
  const [explaining, setExplaining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (!status.enabled) return;
    let active = true;
    actions
      .isDenied()
      .then((value) => {
        if (active) setDenied(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [status.enabled, actions]);

  async function run(task: () => Promise<LocationStatus>) {
    setBusy(true);
    setError(null);
    try {
      setStatus(await task());
      setExplaining(false);
    } catch (e) {
      setError(messageOf(e));
      if (e instanceof LocationFailureError && e.reason === "denied") setDenied(true);
    } finally {
      setBusy(false);
    }
  }

  /** 距離の条件：押した直後に表示を切り替え、保存できなかったら元に戻す（ほかの設定と同じ） */
  async function choose(km: number | null) {
    const previous = status;
    setStatus({ ...status, maxDistanceKm: km });
    setBusy(true);
    setError(null);
    try {
      setStatus(await actions.choose(km));
    } catch (e) {
      setStatus(previous);
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (!status.enabled) {
    return (
      <Card>
        <View style={styles.stack}>
          <Muted>
            使うと、お相手の条件に「○km以内」を選べるようになり、AIマッチングの提案にお相手との距離の目安が出ます。使わなくても、お住まいの都道府県でお相手を探します。
          </Muted>
          {explaining ? (
            <View style={styles.consent}>
              <Text style={styles.consentTitle}>位置情報を使う前に</Text>
              {CONSENT_POINTS.map((point) => (
                <View key={point.title} style={styles.point}>
                  <Text style={styles.pointTitle}>{point.title}</Text>
                  <Muted>{point.body}</Muted>
                </View>
              ))}
              <Button loading={busy} onPress={() => void run(actions.start)}>
                同意して位置情報を使う
              </Button>
              <Button variant="text" disabled={busy} onPress={() => setExplaining(false)}>
                やめておく
              </Button>
            </View>
          ) : (
            <Button variant="secondary" onPress={() => setExplaining(true)}>
              位置情報を使う
            </Button>
          )}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {denied && error ? (
            <Button variant="text" onPress={actions.openSettings}>
              端末の設定を開く
            </Button>
          ) : null}
        </View>
      </Card>
    );
  }

  return (
    <Card>
      <View style={styles.stack}>
        <Text style={styles.on}>
          位置情報を使っています
          {status.updatedAt ? (
            <Text style={styles.updated}>（最後に更新：{formatDateTime(status.updatedAt)}）</Text>
          ) : null}
        </Text>
        {denied ? (
          <Notice tone="warn">
            {`端末で位置情報の許可が取り消されているため、場所は新しくなりません。保存している場所は、最後の更新から${LOCATION_RETENTION_DAYS}日で消えます。すぐに消すときは、下の「位置情報を使うのをやめる」を押してください。`}
          </Notice>
        ) : null}
        <View accessibilityRole="radiogroup" style={styles.options}>
          <Text style={styles.legend}>お相手との距離</Text>
          <Muted>
            位置情報を使っているお相手は、この距離の中から選びます。使っていないお相手は、お住まいの都道府県の条件で選びます。
          </Muted>
          {[null, ...MAX_DISTANCE_OPTIONS].map((km) => (
            <RadioRow
              key={km ?? "any"}
              label={maxDistanceLabel(km)}
              selected={status.maxDistanceKm === km}
              onPress={() => {
                if (!busy && status.maxDistanceKm !== km) void choose(km);
              }}
            />
          ))}
        </View>
        <Button variant="secondary" loading={busy} onPress={() => void run(actions.refresh)}>
          今の場所に更新する
        </Button>
        <Button variant="text" disabled={busy} onPress={() => void run(actions.stop)}>
          位置情報を使うのをやめる
        </Button>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {denied ? (
          <Button variant="text" onPress={actions.openSettings}>
            端末の設定を開く
          </Button>
        ) : null}
      </View>
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.md },
  consent: {
    gap: space.md,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    padding: space.lg,
  },
  consentTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  point: { gap: space.xs },
  pointTitle: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  on: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  updated: { color: colors.muted, fontSize: font.small, fontWeight: "400" },
  options: { gap: space.sm },
  legend: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
}));
