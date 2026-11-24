import Link from "next/link";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { type AgentMonitoring, formatMeasure, formatShare } from "@/lib/agent-monitoring";

/** AIの様子の集計を並べる（ワーカーが数えた結果をそのまま見せる。表示だけを決める） */
export function AgentReport({
  report,
  names,
}: {
  report: AgentMonitoring;
  names: Map<string, string>;
}) {
  const { sessions, judgments, likeness, style, outliers } = report;
  const maxBin = Math.max(1, ...judgments.histogram.map((b) => b.count));
  const maxRating = Math.max(1, ...likeness.distribution.map((d) => d.count));
  return (
    <>
      <p className="text-sm text-muted">
        {report.from}〜{report.to}（直近{report.days}日）
      </p>
      {sessions.capped ? (
        <Alert tone="warn">
          会話が多いため、新しい {sessions.limit.toLocaleString("ja-JP")} 件だけを集計しました。
        </Alert>
      ) : null}

      <Section title="会話と判定">
        <Card className="space-y-4">
          <dl className="grid grid-cols-3 gap-x-3 gap-y-3 text-sm">
            <Stat label="会話" value={sessions.total} />
            <Stat label="完了" value={sessions.done} />
            <Stat label="待ち" value={sessions.waiting} />
            <Stat label="破棄（連絡先・指示の書き込み）" value={sessions.discarded} />
            <Stat label="失敗" value={sessions.failed} />
            <Stat
              label="提案になった"
              value={sessions.proposalPairs}
              note={`完了の${formatShare(sessions.proposalPairs, sessions.done)}`}
            />
            <Stat
              label="判定が OK"
              value={formatShare(judgments.ok, judgments.count)}
              note={`${judgments.ok}/${judgments.count}`}
            />
            <Stat
              label="両方が OK"
              value={formatShare(judgments.bothOk, judgments.sessions)}
              note={`${judgments.bothOk}/${judgments.sessions}`}
            />
            <Stat
              label="点数の平均"
              value={judgments.mean === null ? "－" : judgments.mean.toFixed(2)}
            />
          </dl>
          <div>
            <h3 className="text-sm font-bold">判定の点数の分布</h3>
            <ul className="mt-2 space-y-1 text-xs" aria-label="判定の点数の分布">
              {judgments.histogram.map((bin) => (
                <li key={bin.from} className="flex items-center gap-2">
                  <span className="w-16 shrink-0 text-muted">
                    {bin.from.toFixed(1)}〜{bin.to.toFixed(1)}
                  </span>
                  <Bar ratio={bin.count / maxBin} />
                  <span className="w-8 shrink-0 text-right">{bin.count}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      </Section>

      <Section
        title="本人らしさ"
        lead="提案に答えるときに、本人が「AIの会話がどのくらい自分らしかったか」を5段階で答えたもの。"
      >
        <Card className="space-y-4">
          {likeness.count === 0 ? (
            <p className="text-sm text-muted">この期間の回答はまだありません。</p>
          ) : (
            <>
              <p className="text-sm">
                回答 {likeness.count}件・平均{" "}
                <span className="font-bold">{likeness.mean?.toFixed(1)}</span> / 5
              </p>
              <ul className="space-y-1 text-xs" aria-label="本人らしさの分布">
                {likeness.distribution.map((d) => (
                  <li key={d.rating} className="flex items-center gap-2">
                    <span className="w-16 shrink-0 text-muted">{d.rating}</span>
                    <Bar ratio={d.count / maxRating} />
                    <span className="w-8 shrink-0 text-right">{d.count}</span>
                  </li>
                ))}
              </ul>
              <div>
                <h3 className="text-sm font-bold">話し方の設定ごとの平均</h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {likeness.bySetting.map((g) => (
                    <li key={`${g.question}-${g.value}`}>
                      {g.title}：{g.label}　平均 {g.mean.toFixed(1)}（{g.count}件）
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </Card>
      </Section>

      <Section
        title="話し方の設定どおりか"
        lead={`${style.people}人の AI（のべ ${style.speakers}）。目安は会話の指示の言葉（「1〜2文」など）から決めたもの。`}
      >
        <ul className="space-y-2">
          {style.adherence.map((row) => (
            <li key={`${row.key}-${row.value}`}>
              <Card className="space-y-1 py-3">
                <p className="font-bold">
                  {row.title}：{row.valueLabel}
                </p>
                <p className="text-sm">
                  平均 {formatMeasure(row.mean, row.unit)}
                  <span className="text-muted">
                    （{formatMeasure(row.low, row.unit)}〜{formatMeasure(row.high, row.unit)}）
                  </span>
                  {row.guide ? (
                    <>
                      ・目安 {row.guide}・目安に入った {formatShare(row.within, row.judged)}
                      <span className="text-muted">
                        （{row.within}/{row.judged}）
                      </span>
                    </>
                  ) : null}
                </p>
                <p className="text-xs text-muted">
                  {row.people}人（のべ {row.speakers}）
                </p>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="同じ会話で、設定が違う2人の話し方が違うか"
        lead="相手に引きずられて、同じ話し方になっていないかを見ます。"
      >
        <ul className="space-y-2">
          {style.contrasts.map((row) => (
            <li key={row.question}>
              <Card className="space-y-1 py-3">
                <p className="font-bold">
                  {row.title}：{row.firstLabel} と {row.secondLabel}
                </p>
                {row.pairs === 0 ? (
                  <p className="text-sm text-muted">この組み合わせの会話はありません。</p>
                ) : (
                  <p className="text-sm">
                    {row.firstLabel} {formatMeasure(row.firstMean, row.unit)}・{row.secondLabel}{" "}
                    {formatMeasure(row.secondMean, row.unit)}・設定どおりの向きに違った{" "}
                    {formatShare(row.expected, row.pairs)}
                    <span className="text-muted">
                      （{row.expected}/{row.pairs}）
                    </span>
                  </p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="多くの人の AI が使う言い回し">
        <Card className="space-y-3">
          <p className="text-sm">
            全体の4分の1以上（{style.commonPhrases.floor}人以上）が使う言い回しは
            {style.commonPhrases.kinds}種類。発言のうち、それを1つ以上含む割合は{" "}
            {formatMeasure(style.commonPhrases.messageShare, "")}。
          </p>
          {style.commonPhrases.top.length > 0 ? (
            <ul className="space-y-1 text-sm">
              {style.commonPhrases.top.map((p) => (
                <li key={p.phrase}>
                  「{p.phrase}」 {p.people}人
                  <span className="text-muted">
                    （{formatShare(p.people, style.commonPhrases.people)}）
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </Section>

      <Section title="本人の回答と人物像">
        <Card className="space-y-3 text-sm">
          <p>
            相手にない自分の趣味を、会話で話題にした AI：{" "}
            {formatShare(style.ownInterests.mentioned, style.ownInterests.eligible)}
            <span className="text-muted">
              （{style.ownInterests.mentioned}/{style.ownInterests.eligible}）
            </span>
          </p>
          <p>
            人物像の文章に、回答にない性格の言葉（{style.addedTraits.wordCount}
            語で数える）が入っていた：{" "}
            {formatShare(style.addedTraits.withAdded, style.addedTraits.written)}
            <span className="text-muted">
              （{style.addedTraits.withAdded}/{style.addedTraits.written}）
            </span>
          </p>
          {style.addedTraits.top.length > 0 ? (
            <p className="text-muted">
              多い言葉：
              {style.addedTraits.top.map((w) => `${w.word}（${w.count}）`).join("、")}
            </p>
          ) : null}
        </Card>
      </Section>

      <Section
        title="設定とずれた AI"
        lead="会話の画面で、どんな話し方だったかを確かめられます。ずれの大きい順に、種類ごとに20件まで。"
      >
        <ul className="space-y-2">
          {outliers.map((kind) => (
            <li key={kind.kind}>
              <Card className="space-y-2 py-3">
                <p className="font-bold">
                  {kind.label}
                  <span className="ml-2 text-sm font-normal text-muted">{kind.count}件</span>
                </p>
                {kind.items.length > 0 ? (
                  <ul className="space-y-1 text-sm">
                    {kind.items.map((item) => (
                      <li key={`${item.sessionId}-${item.side}`}>
                        <Link href={`/admin/sessions/${item.sessionId}`} className="underline">
                          {item.runDate ?? ""} {names.get(item.userId) ?? "退会"}さんの AI
                        </Link>
                        <span className="text-muted">
                          （{formatMeasure(item.value, item.unit)}）
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {kind.count > kind.items.length ? (
                  <p className="text-xs text-muted">ほか {kind.count - kind.items.length}件</p>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold">{title}</h2>
        {lead ? <p className="mt-1 text-sm text-muted">{lead}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: number | string; note?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-bold">
        {value}
        {note ? <span className="block text-xs font-normal text-muted">{note}</span> : null}
      </dd>
    </div>
  );
}

function Bar({ ratio }: { ratio: number }) {
  return (
    <span className="h-2 flex-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
      <span
        className="block h-full rounded-full bg-brand"
        style={{ width: `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%` }}
      />
    </span>
  );
}
