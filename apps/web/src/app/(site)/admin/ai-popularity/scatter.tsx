"use client";

import {
  Fragment,
  type KeyboardEvent,
  type PointerEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  formatGap,
  formatRate,
  GAP_SIDE_LABELS,
  GAP_THRESHOLD,
  type GapSide,
} from "@/lib/ai-popularity";

/** 散布図の1人（名前は表示名。未設定なら「（未設定）」） */
export type ScatterPerson = {
  name: string;
  ai: number;
  person: number;
  gap: number;
  side: GapSide;
};

/** 同じ位置に重なる人をまとめた点（同じ位置なら差も向きも同じ） */
type Cluster = {
  key: string;
  ai: number;
  person: number;
  gap: number;
  side: GapSide;
  names: string[];
  cx: number;
  cy: number;
  r: number;
};

// 図の大きさ（viewBox の単位）。幅いっぱいに伸ばし、狭い画面では横に動かして見る
const WIDTH = 640;
const HEIGHT = 440;
const PLOT = { left: 48, right: 16, top: 44, bottom: 48 };
const PLOT_W = WIDTH - PLOT.left - PLOT.right;
const PLOT_H = HEIGHT - PLOT.top - PLOT.bottom;
const TICKS = [0, 0.25, 0.5, 0.75, 1];
/** 指やマウスが点からこれだけ離れていても、いちばん近い点を拾う（24px 以上の当たり） */
const HIT_RADIUS = 24;
const NAMES_IN_TOOLTIP = 4;

export const SIDE_COLORS: Record<GapSide, string> = {
  ai: "var(--color-chart-ai)",
  even: "var(--color-chart-even)",
  person: "var(--color-chart-person)",
};

const toX = (person: number) => PLOT.left + person * PLOT_W;
const toY = (ai: number) => PLOT.top + (1 - ai) * PLOT_H;

function clusterPeople(people: ScatterPerson[]): Cluster[] {
  const groups = new Map<string, ScatterPerson[]>();
  for (const p of people) {
    const key = `${Math.round(p.ai * 1000)}:${Math.round(p.person * 1000)}`;
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }
  return [...groups.entries()]
    .map(([key, members]) => {
      const first = members[0]!;
      return {
        key,
        ai: first.ai,
        person: first.person,
        gap: first.gap,
        side: first.side,
        names: members.map((m) => m.name).sort((a, b) => a.localeCompare(b, "ja")),
        cx: toX(first.person),
        cy: toY(first.ai),
        // 重なる人が多いほど少し大きく（1人で直径10、10人ほどで直径24まで）
        r: Math.min(5 + 2.5 * Math.sqrt(members.length - 1), 12),
      };
    })
    .sort((a, b) => a.person - b.person || b.ai - a.ai);
}

function describeCluster(cluster: Cluster): string {
  const who =
    cluster.names.length > 1
      ? `${cluster.names.slice(0, NAMES_IN_TOOLTIP).join("、")}${
          cluster.names.length > NAMES_IN_TOOLTIP
            ? ` ほか${cluster.names.length - NAMES_IN_TOOLTIP}人`
            : ""
        }（${cluster.names.length}人）`
      : cluster.names[0];
  return `${who}。AIのモテ ${formatRate(cluster.ai)}、本人のモテ ${formatRate(
    cluster.person,
  )}、差 ${formatGap(cluster.gap)}ポイント（${GAP_SIDE_LABELS[cluster.side]}）`;
}

/**
 * AIのモテ（縦）と本人のモテ（横）の散布図。点は利用者（同じ位置に重なる人は1つにまとめる）。
 * 色は差の向き、灰色の帯は差が小さい範囲、破線は平均。点に近づける・矢印キーで移ると、その点の人と数を出す。
 * 同じ数は、下の表でも読める（図を見なくても分かるように）
 */
export function PopularityScatter({
  people,
  aiMean,
  personMean,
}: {
  people: ScatterPerson[];
  aiMean: number;
  personMean: number;
}) {
  const clusters = useMemo(() => clusterPeople(people), [people]);
  const [active, setActive] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const clipId = `popularity-plot-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  // 差が小さい帯：（AI − 平均）−（本人 − 平均）が ±GAP_THRESHOLD の間。傾き1の2本の線にはさまれる
  const offset = aiMean - personMean;
  const bandCorners: [person: number, ai: number][] = [
    [0, offset - GAP_THRESHOLD],
    [1, 1 + offset - GAP_THRESHOLD],
    [1, 1 + offset + GAP_THRESHOLD],
    [0, offset + GAP_THRESHOLD],
  ];
  const band = bandCorners.map(([person, ai]) => `${toX(person)},${toY(ai)}`).join(" ");

  // 灰色を後ろに、点の大きいものを先に描く（小さい点が隠れない）
  const drawOrder = clusters
    .map((c, index) => ({ c, index }))
    .sort((a, b) => Number(b.c.side === "even") - Number(a.c.side === "even") || b.c.r - a.c.r);

  function pick(event: PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const vx = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const vy = ((event.clientY - rect.top) / rect.height) * HEIGHT;
    let best: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    clusters.forEach((c, index) => {
      const distance = Math.hypot(c.cx - vx, c.cy - vy);
      if (distance <= HIT_RADIUS + c.r && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    setActive(best);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (clusters.length === 0) return;
    const last = clusters.length - 1;
    const current = active ?? -1;
    const next: Record<string, number> = {
      ArrowRight: Math.min(current + 1, last),
      ArrowDown: Math.min(current + 1, last),
      ArrowLeft: Math.max(current - 1, 0),
      ArrowUp: Math.max(current - 1, 0),
      Home: 0,
      End: last,
    };
    if (event.key in next) {
      event.preventDefault();
      setActive(next[event.key]!);
    } else if (event.key === "Escape") {
      setActive(null);
    }
  }

  const current = active === null ? null : (clusters[active] ?? null);

  return (
    <div className="space-y-3">
      <Legend />
      <p className="text-xs text-muted [word-break:auto-phrase]">
        点にマウスを置く・指で触れると、その点の人と数が出ます（狭い画面では、図を横に動かせます）
      </p>
      <div className="overflow-x-auto">
        <div
          className="relative min-w-[520px] max-w-[760px] rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          role="group"
          aria-label="AIのモテと本人のモテの散布図。矢印キーで点を移ると、その点の人と数を読み上げます"
          tabIndex={0}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="block h-auto w-full select-none"
            aria-hidden="true"
            onPointerMove={pick}
            onPointerDown={pick}
            onPointerLeave={(event) => {
              // 指で触れたときは、指を離すと pointerleave が来る。選んだ点を残し、図の外に触れたら消す（onBlur）
              if (event.pointerType !== "touch") setActive(null);
            }}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={PLOT.left} y={PLOT.top} width={PLOT_W} height={PLOT_H} />
              </clipPath>
            </defs>

            {/* 目盛り（控えめに） */}
            {TICKS.map((t) => (
              <g key={t}>
                <line
                  x1={toX(t)}
                  x2={toX(t)}
                  y1={PLOT.top}
                  y2={PLOT.top + PLOT_H}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                />
                <line
                  x1={PLOT.left}
                  x2={PLOT.left + PLOT_W}
                  y1={toY(t)}
                  y2={toY(t)}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                />
                <text
                  x={toX(t)}
                  y={PLOT.top + PLOT_H + 18}
                  textAnchor="middle"
                  fontSize={12}
                  fill="var(--color-muted)"
                >
                  {Math.round(t * 100)}%
                </text>
                <text
                  x={PLOT.left - 8}
                  y={toY(t)}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize={12}
                  fill="var(--color-muted)"
                >
                  {Math.round(t * 100)}%
                </text>
              </g>
            ))}

            {/* 軸の名前 */}
            <text x={4} y={16} fontSize={13} fontWeight={700} fill="var(--color-ink)">
              ↑ AIのモテ（話した人が「楽しかった」）
            </text>
            <text
              x={WIDTH - PLOT.right}
              y={HEIGHT - 6}
              textAnchor="end"
              fontSize={13}
              fontWeight={700}
              fill="var(--color-ink)"
            >
              本人のモテ（届いた提案で「いいね」）→
            </text>

            {/* 差が小さい範囲の帯 */}
            <polygon
              points={band}
              clipPath={`url(#${clipId})`}
              fill="var(--color-chart-even)"
              fillOpacity={0.14}
            />

            {/* 平均（破線） */}
            <line
              x1={toX(personMean)}
              x2={toX(personMean)}
              y1={PLOT.top}
              y2={PLOT.top + PLOT_H}
              stroke="var(--color-muted)"
              strokeWidth={1}
              strokeDasharray="4 4"
            />
            <line
              x1={PLOT.left}
              x2={PLOT.left + PLOT_W}
              y1={toY(aiMean)}
              y2={toY(aiMean)}
              stroke="var(--color-muted)"
              strokeWidth={1}
              strokeDasharray="4 4"
            />
            <text
              x={toX(personMean)}
              y={PLOT.top - 8}
              textAnchor="middle"
              fontSize={12}
              fill="var(--color-muted)"
            >
              平均 {formatRate(personMean)}
            </text>
            <text
              x={PLOT.left + PLOT_W - 4}
              y={toY(aiMean) - 6}
              textAnchor="end"
              fontSize={12}
              fill="var(--color-muted)"
              stroke="var(--color-surface)"
              strokeWidth={3}
              paintOrder="stroke"
            >
              平均 {formatRate(aiMean)}
            </text>

            {/* 向きの名前（左上はAIのほうが、右下は本人のほうが高い） */}
            <text
              x={PLOT.left + 8}
              y={PLOT.top + 18}
              fontSize={12}
              fill="var(--color-muted)"
              stroke="var(--color-surface)"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {GAP_SIDE_LABELS.ai}
            </text>
            <text
              x={PLOT.left + PLOT_W - 8}
              y={PLOT.top + PLOT_H - 10}
              textAnchor="end"
              fontSize={12}
              fill="var(--color-muted)"
              stroke="var(--color-surface)"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {GAP_SIDE_LABELS.person}
            </text>

            {/* 点（面の色のふちで、重なっても1つずつ見える） */}
            {drawOrder.map(({ c }) => (
              <circle
                key={c.key}
                cx={c.cx}
                cy={c.cy}
                r={c.r}
                fill={SIDE_COLORS[c.side]}
                stroke="var(--color-surface)"
                strokeWidth={2}
              />
            ))}

            {/* いま選んでいる点（いちばん上に描き、外側に輪を付ける） */}
            {current ? (
              <g>
                <circle
                  cx={current.cx}
                  cy={current.cy}
                  r={current.r}
                  fill={SIDE_COLORS[current.side]}
                  stroke="var(--color-surface)"
                  strokeWidth={2}
                />
                <circle
                  cx={current.cx}
                  cy={current.cy}
                  r={current.r + 3}
                  fill="none"
                  stroke="var(--color-ink)"
                  strokeWidth={2}
                />
              </g>
            ) : null}
          </svg>

          {current ? <Tooltip cluster={current} /> : null}
          <p className="sr-only" aria-live="polite">
            {current ? describeCluster(current) : ""}
          </p>
        </div>
      </div>
    </div>
  );
}

/** 凡例：色は差の向き、帯と破線と点の大きさの意味（文字は文字の色。色は点の見本だけ） */
function Legend() {
  const sides: { side: GapSide; note: string }[] = [
    { side: "ai", note: `差が+${Math.round(GAP_THRESHOLD * 100)}以上` },
    { side: "even", note: "灰色の帯の中" },
    { side: "person", note: `差が−${Math.round(GAP_THRESHOLD * 100)}以下` },
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {sides.map(({ side, note }) => (
        <li key={side} className="flex items-center gap-1.5">
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <circle cx="5" cy="5" r="5" fill={SIDE_COLORS[side]} />
          </svg>
          <span className="font-bold text-ink">{GAP_SIDE_LABELS[side]}</span>（{note}）
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true">
          <line
            x1="0"
            x2="16"
            y1="5"
            y2="5"
            stroke="var(--color-muted)"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
        </svg>
        平均
      </li>
      <li>点が大きいほど、同じ位置に重なる人が多い</li>
    </ul>
  );
}

function Tooltip({ cluster }: { cluster: Cluster }) {
  // 点の上に出す。上の端では下に、左右の端では内側に寄せる
  const left = (cluster.cx / WIDTH) * 100;
  const top = (cluster.cy / HEIGHT) * 100;
  const below = cluster.cy < PLOT.top + 110;
  const tx = cluster.cx < 150 ? "0%" : cluster.cx > WIDTH - 150 ? "-100%" : "-50%";
  const ty = below ? `${cluster.r + 10}px` : `calc(-100% - ${cluster.r + 10}px)`;
  const shown = cluster.names.slice(0, NAMES_IN_TOOLTIP);
  const rest = cluster.names.length - shown.length;
  return (
    <div
      className="pointer-events-none absolute z-10 w-max max-w-[15rem] rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-lg"
      style={{ left: `${left}%`, top: `${top}%`, transform: `translate(${tx}, ${ty})` }}
    >
      {/* 名前の途中では改行しない（名前の間と「ほか n人」の前でだけ改行する。設計判断 186） */}
      <p className="break-keep font-bold text-ink wrap-anywhere">
        {shown.map((name, i) => (
          <Fragment key={i}>
            {i > 0 ? (
              <>
                、<wbr />
              </>
            ) : null}
            {name}
          </Fragment>
        ))}
        {cluster.names.length > 1 ? (
          <>
            <wbr />
            <span className="whitespace-nowrap font-normal text-muted">
              {rest > 0 ? ` ほか${rest}人` : ""}（{cluster.names.length}人）
            </span>
          </>
        ) : null}
      </p>
      <dl className="mt-1 grid grid-cols-[auto_auto] items-baseline gap-x-3 gap-y-0.5">
        <dt className="text-muted">AIのモテ</dt>
        <dd className="text-right font-bold tabular-nums text-ink">{formatRate(cluster.ai)}</dd>
        <dt className="text-muted">本人のモテ</dt>
        <dd className="text-right font-bold tabular-nums text-ink">{formatRate(cluster.person)}</dd>
        <dt className="text-muted">差</dt>
        <dd className="text-right font-bold tabular-nums text-ink">
          {formatGap(cluster.gap)}ポイント
        </dd>
      </dl>
      <p className="mt-1 flex items-center gap-1.5 text-muted">
        <span
          className="inline-block h-0.5 w-3 rounded-full"
          style={{ background: SIDE_COLORS[cluster.side] }}
          aria-hidden="true"
        />
        {GAP_SIDE_LABELS[cluster.side]}
      </p>
    </div>
  );
}
