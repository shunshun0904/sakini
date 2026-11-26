"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError } from "@sakini/api-client";
import {
  DISTANCE_BAND_LABELS,
  DISTANCE_BANDS,
  LOCATION_RETENTION_DAYS,
  MAX_DISTANCE_OPTIONS,
  PATHS,
  maxDistanceLabel,
  type LocationStatus,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceFieldset, ChoiceOption } from "@/components/ui/field";
import { api } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { LocationFailureError, readApproximateCell } from "@/lib/geolocation";

const BANDS_TEXT = DISTANCE_BANDS.map((band) => DISTANCE_BAND_LABELS[band]).join("・");

/** 使い始める前の説明（何に使い、何を取り、誰に何が見え、いつ消え、どうやめるか） */
const CONSENT_POINTS: { title: string; body: string }[] = [
  {
    title: "使い道",
    body: `お相手の条件「○km以内」と、AIマッチングの提案に出る、お相手との距離の目安（${BANDS_TEXT}）に使います。`,
  },
  {
    title: "取るもの",
    body: "この端末のおおよその場所です。送る前に約2km四方のマスに丸めるので、正確な場所は送りません。",
  },
  {
    title: "お相手に見えるもの",
    body: "距離の目安だけです（お互いが位置情報を使っているときだけ）。あなたの場所そのものは、お相手に見せません。",
  },
  {
    title: "保存と更新",
    body: `最新の1か所だけを保存します。このサイトを開いたとき、12時間に1回まで新しくします。最後の更新から${LOCATION_RETENTION_DAYS}日たつと消します。`,
  },
  {
    title: "やめ方",
    body: "この設定からいつでもやめられます。やめると、保存した場所と、これまでの提案に出していた距離の目安をすぐに消します。ブラウザの設定で位置情報の許可を取り消すこともできます。",
  },
];

function messageOf(e: unknown): string {
  if (e instanceof LocationFailureError || e instanceof ApiError) return e.message;
  return "保存できませんでした。時間をおいてお試しください。";
}

/**
 * 設定の「位置情報（おおよその場所）」（設計判断 118。docs/location.md）。
 * 既定はオフ。説明を読んで「同意して使う」を押したときだけ、ブラウザに位置情報を求める
 */
export function LocationSettings({ initial }: { initial: LocationStatus }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [explaining, setExplaining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 使っているのに、ブラウザの位置情報の許可が取り消されている（場所は新しくならない） */
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!status.enabled || typeof navigator === "undefined" || !navigator.permissions) return;
    let active = true;
    navigator.permissions
      .query({ name: "geolocation" })
      .then((permission) => {
        if (active) setBlocked(permission.state === "denied");
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [status.enabled]);

  async function run(task: () => Promise<LocationStatus>) {
    setBusy(true);
    setError(null);
    try {
      setStatus(await task());
      setExplaining(false);
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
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
      setStatus(await api.setLocationCondition({ maxDistanceKm: km }));
      router.refresh();
    } catch (e) {
      setStatus(previous);
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (!status.enabled) {
    return (
      <Card className="space-y-3 text-sm">
        <p className="leading-relaxed text-muted">
          使うと、お相手の条件に「○km以内」を選べるようになり、AIマッチングの提案にお相手との距離の目安が出ます。
          使わなくても、お住まいの都道府県でお相手を探します。
        </p>
        {explaining ? (
          <div className="space-y-3 rounded-xl border border-line p-4">
            <p className="font-bold">位置情報を使う前に</p>
            <dl className="space-y-2">
              {CONSENT_POINTS.map((point) => (
                <div key={point.title}>
                  <dt className="font-bold">{point.title}</dt>
                  <dd className="leading-relaxed text-muted">{point.body}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted">
              くわしくは
              <Link href={PATHS.privacy} className="underline">
                プライバシーポリシー
              </Link>
              をご覧ください。
            </p>
            <div className="flex flex-col gap-2">
              <Button
                loading={busy}
                onClick={() =>
                  void run(async () =>
                    api.updateLocation({ cell: await readApproximateCell(), agreed: true }),
                  )
                }
              >
                同意して位置情報を使う
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setExplaining(false)}>
                やめておく
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" onClick={() => setExplaining(true)}>
            位置情報を使う
          </Button>
        )}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </Card>
    );
  }

  return (
    <Card className="space-y-4 text-sm">
      <p>
        <span className="font-bold">位置情報を使っています</span>
        {status.updatedAt ? (
          <span className="ml-2 text-muted">
            （最後に更新：{formatDateTime(status.updatedAt)}）
          </span>
        ) : null}
      </p>
      {blocked ? (
        <Alert tone="warn">
          ブラウザで位置情報の許可が取り消されているため、場所は新しくなりません。保存している場所は、最後の更新から
          {LOCATION_RETENTION_DAYS}
          日で消えます。すぐに消すときは、下の「位置情報を使うのをやめる」を押してください。
        </Alert>
      ) : null}
      <ChoiceFieldset
        legend="お相手との距離"
        help="位置情報を使っているお相手は、この距離の中から選びます。使っていないお相手は、お住まいの都道府県の条件で選びます。"
      >
        {[null, ...MAX_DISTANCE_OPTIONS].map((km) => (
          <ChoiceOption
            key={km ?? "any"}
            type="radio"
            name="max-distance"
            value={km === null ? "any" : String(km)}
            label={maxDistanceLabel(km)}
            checked={status.maxDistanceKm === km}
            disabled={busy}
            onChange={(checked) => {
              if (checked) void choose(km);
            }}
          />
        ))}
      </ChoiceFieldset>
      <div className="flex flex-col gap-2">
        <Button
          variant="secondary"
          loading={busy}
          onClick={() =>
            void run(async () => api.updateLocation({ cell: await readApproximateCell() }))
          }
        >
          今の場所に更新する
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void run(() => api.stopLocation())}>
          位置情報を使うのをやめる
        </Button>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </Card>
  );
}
