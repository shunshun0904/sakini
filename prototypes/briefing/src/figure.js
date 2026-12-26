import { BUST } from "./bust.js";
/* 姿の形：頭・首・服（bust.js）を読み、髪を頭の形に沿ってとかす。単位は 10cm、原点は両目のまん中、+z が正面 */
const dec = (s, T) => new T(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);
export const lerp = (a, b, t) => a + (b - a) * t,
  clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
export const random = (s) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const normals = (p, f) => {
  const n = new Float32Array(p.length);
  for (let i = 0; i < f.length; i += 3) {
    const a = f[i] * 3,
      b = f[i + 1] * 3,
      c = f[i + 2] * 3,
      ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2],
      vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2],
      x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      n[k] += x;
      n[k + 1] += y;
      n[k + 2] += z;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
};
let cache;
export function bust() {
  if (cache) return cache;
  const n = BUST.n,
    pos = Float32Array.from(dec(BUST.p, Int16Array), (v) => v / 8000),
    index = dec(BUST.i, Uint16Array),
    [ts, tn] = BUST.parts.teeth,
    t3 = dec(BUST.t, Uint8Array),
    nor = normals(pos, index);
  for (let i = ts; i < ts + tn; i++) {
    pos[i * 3 + 1] -= 0.045;
    pos[i * 3 + 2] += 0.022;
  } // 上の歯を少し下げ、口を開けたときに先だけ見せる
  const tone = new Uint8Array(n * 4),
    [s0, sn] = BUST.parts.skin,
    [c0, cn] = BUST.parts.coat;
  for (let i = c0; i < c0 + cn; i++)
    pos[i * 3] *= lerp(1, 0.9, smooth(0.7, 1.9, Math.abs(pos[i * 3])));
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) tone[i * 4 + c] = t3[i * 3 + c];
    const x = pos[i * 3],
      z = pos[i * 3 + 2] - HEAD[2];
    if (i >= s0 && i < s0 + sn)
      tone[i * 4 + 3] = 255 * smooth(-0.02, 0.09, pos[i * 3 + 1] - hairline(Math.atan2(x, z)));
  }
  const morph = Object.values(BUST.m).map(([a, b]) => {
    const j = dec(a, Uint16Array),
      d = dec(b, Int16Array),
      m = new Float32Array(n * 3);
    j.forEach((v, k) => {
      for (let c = 0; c < 3; c++) m[v * 3 + c] = d[k * 3 + c] / 8000;
    });
    const q = normals(
      pos.map((v, i) => v + m[i]),
      index,
    );
    return { p: m, n: q.map((v, i) => v - nor[i]) };
  });
  return (cache = {
    n,
    pos,
    nor,
    tone,
    index,
    morph,
    eyes: BUST.eyes,
    parts: BUST.parts,
    radius: radiusMap(pos, index, BUST.parts.skin),
  });
}
/* 頭の中心から見た、方向ごとの表面までの長さ（髪が頭にめりこまないように使う） */
export const HEAD = [0, 0.22, -0.66];
const LA = 48,
  LO = 96;
function radiusMap(p, f, [, , start, len]) {
  const g = new Float32Array(LA * LO),
    put = (x, y, z) => {
      x -= HEAD[0];
      y -= HEAD[1];
      z -= HEAD[2];
      const r = Math.hypot(x, y, z),
        a = Math.min(LA - 1, Math.floor((Math.acos(clamp(y / r, -1, 1)) / Math.PI) * LA)),
        b = Math.floor((Math.atan2(x, z) / (2 * Math.PI) + 1) * LO) % LO;
      if (r > g[a * LO + b]) g[a * LO + b] = r;
    };
  for (let i = start; i < start + len; i += 3) {
    const [a, b, c] = [f[i] * 3, f[i + 1] * 3, f[i + 2] * 3];
    for (let u = 0; u <= 4; u++)
      for (let v = 0; v <= 4 - u; v++) {
        const s = u / 4,
          t = v / 4,
          w = 1 - s - t;
        put(
          p[a] * w + p[b] * s + p[c] * t,
          p[a + 1] * w + p[b + 1] * s + p[c + 1] * t,
          p[a + 2] * w + p[b + 2] * s + p[c + 2] * t,
        );
      }
  }
  for (let k = 0; k < 6; k++) {
    const h = g.slice();
    for (let a = 0; a < LA; a++)
      for (let b = 0; b < LO; b++)
        if (!h[a * LO + b]) {
          let s = 0,
            c = 0;
          for (const [i, j] of [
            [-1, 0],
            [1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const v = h[clamp(a + i, 0, LA - 1) * LO + ((b + j + LO) % LO)];
            if (v) {
              s += v;
              c++;
            }
          }
          if (c) g[a * LO + b] = s / c;
        }
  }
  return (x, y, z) => {
    const r = Math.hypot(x, y, z) || 1,
      a = clamp((Math.acos(clamp(y / r, -1, 1)) / Math.PI) * LA - 0.5, 0, LA - 1.001),
      b = ((Math.atan2(x, z) / (2 * Math.PI) + 1) * LO - 0.5 + LO) % LO,
      i = Math.floor(a),
      j = Math.floor(b),
      s = a - i,
      t = b - j,
      k = (j + 1) % LO;
    return (
      (g[i * LO + j] * (1 - t) + g[i * LO + k] * t) * (1 - s) +
      (g[(i + 1) * LO + j] * (1 - t) + g[(i + 1) * LO + k] * t) * s
    );
  };
}
/* 生えぎわの高さ：正面からの角度（0 正面 → π 真後ろ）ごと */
const LINE = [
  [0, 0.68],
  [0.3, 0.7],
  [0.55, 0.66],
  [0.8, 0.5],
  [0.98, 0.26],
  [1.16, 0.06],
  [1.42, 0.06],
  [1.62, 0.2],
  [1.86, -0.05],
  [2.1, -0.5],
  [2.5, -0.82],
  [3.15, -0.92],
];
const hairline = (a) => {
  a = Math.abs(a);
  for (let i = 1; i < LINE.length; i++)
    if (a <= LINE[i][0])
      return lerp(LINE[i - 1][1], LINE[i][1], smooth(LINE[i - 1][0], LINE[i][0], a));
  return LINE.at(-1)[1];
};
export const POINTS = 18;
/* 髪型：part 分け目の x、tip・back 横と後ろの毛先の高さ、curl 内巻き、vol ふくらみ、wisp 額にかかる細い前髪の割合 */
export const HAIR = {
  bob: { part: 0.15, tip: -1.02, back: -1.14, curl: 0.62, vol: 1, wisp: 0.62, side: [-0.36, -0.9] },
  short: { part: -0.2, tip: -0.2, back: -0.8, curl: 0.1, vol: 0.86, wisp: 0.5, side: [0.14, -0.2] },
};
const bez = (a, b, c, d, t) => {
  const u = 1 - t;
  return [0, 1, 2].map(
    (k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k],
  );
};
export function comb(B, name, count = 5600, seed = 7) {
  const S = HAIR[name],
    R = B.radius,
    rnd = random(seed),
    out = new Float32Array(count * POINTS * 4),
    [cx, cy, cz] = HEAD,
    near = [],
    roots = [];
  const root = () => {
    for (;;) {
      const y = rnd() * 2 - 1,
        a = rnd() * Math.PI * 2,
        s = Math.sqrt(1 - y * y),
        u = [s * Math.sin(a), y, s * Math.cos(a)],
        r = R(...u),
        p = [cx + u[0] * r, cy + u[1] * r, cz + u[2] * r];
      if (p[1] > hairline(Math.atan2(p[0], p[2] - cz)) + rnd() * 0.05) return p;
    }
  };
  const outside = (p, lift) => {
    const x = p[0] - cx,
      y = p[1] - cy,
      z = p[2] - cz,
      q = Math.hypot(x, y, z),
      m = R(x / q, y / q, z / q) + lift;
    if (q < m) {
      p[0] = cx + (x / q) * m;
      p[1] = cy + (y / q) * m;
      p[2] = cz + (z / q) * m;
    }
    return p;
  };
  const away = (p) => smooth(0, 0.42, Math.abs(p[0] - S.part)),
    top = (p) => lerp(1, 0.62, smooth(0.55, 1.0, p[1])); // 分け目ぎわと頭のてっぺんは、ふくらみを抑える
  /* 前髪と顔まわり：分け目から左右へ流し、目じりの外を通って頬の横へ落とす。細い毛は額にかけ、眉の上で止める */
  const fringe = (p, layer, j, kind) => {
    const s = p[0] > S.part ? 1 : -1,
      a = Math.min(1, Math.abs(p[0] - S.part) / 0.6),
      o = lerp(0.03, 0.15, layer) * S.vol;
    let q;
    if (kind) {
      const e = clamp(p[0] + s * lerp(0.08, 0.4, rnd()) * (0.55 + 0.45 * a), -0.66, 0.66),
        y = lerp(0.36, 0.13, smooth(0.12, 0.66, Math.abs(e))) + j[0] * 0.1;
      q = [
        p,
        [p[0] + s * 0.05, p[1] + 0.13 + o * 0.5, p[2] + 0.13],
        [lerp(p[0], e, 0.55) + s * 0.05, 0.66, 0.34],
        [e, y, 0.2],
      ];
    } else
      q = [
        p,
        [p[0] + s * 0.16, p[1] + 0.16 + o * 0.6, p[2] + 0.1],
        [s * (0.71 + 0.1 * layer), 0.58 + 0.14 * (1 - a), 0.14 + 0.08 * (1 - a)],
        [
          s * (0.745 + 0.08 * layer + j[0] * 0.05),
          lerp(...S.side, Math.pow(rnd(), 0.7)),
          -0.17 - 0.12 * layer + j[1] * 0.34,
        ],
      ];
    return Array.from({ length: POINTS }, (_, i) => {
      const t = Math.pow(i / (POINTS - 1), 1.2);
      return outside(bez(...q, t), 0.012 + o * Math.min(1, t * 5) * (kind ? 0.42 : 0.8));
    });
  };
  const fall = (p0, layer, j) => {
    let [x, y, z] = p0;
    const side = x > S.part ? 1 : -1,
      az = Math.abs(Math.atan2(x, z - cz)),
      off =
        lerp(0.03, 0.2, layer) *
        S.vol *
        lerp(0.3, 1, Math.max(away(p0), smooth(-0.3, -0.62, p0[2]))),
      pts = [[x, y, z]],
      ds = 0.05,
      tip = lerp(S.tip, S.back, smooth(1.6, 2.6, az)) + j[0] * 0.1;
    const back = smooth(-0.3, -0.62, z),
      bx = x - S.part,
      bz = z + 0.34,
      bl = Math.hypot(bx, bz) || 1;
    let vx = lerp(side * 0.85, bx / bl, back),
      vy = lerp(0.35, 0.55, back),
      vz = lerp(-0.25, bz / bl, back);
    {
      const n0 = [x - cx, y - cy, z - cz],
        q = Math.hypot(...n0),
        d = (vx * n0[0] + vy * n0[1] + vz * n0[2]) / q - 0.1;
      vx -= (n0[0] / q) * d;
      vy -= (n0[1] / q) * d;
      vz -= (n0[2] / q) * d;
    } // つむじから後ろは放射状に流し、生え出る向きは頭に沿わせる
    for (let s = 0; s < 70 && y > tip; s++) {
      let ux = x - cx,
        uy = y - cy,
        uz = z - cz;
      const r = Math.hypot(ux, uy, uz);
      ux /= r;
      uy /= r;
      uz /= r;
      const lift = off * Math.min(1, ((s + 1) * ds) / lerp(0.16, 0.09, back)) * top([x, y, z]),
        on = smooth(0.1, 0, r - R(ux, uy, uz) - lift),
        d = -uy * on,
        g = 0.26; // 頭に触れている間は、頭に沿って滑り落ちる
      vx = vx * (1 - g) - ux * d * g;
      vy = vy * (1 - g) + (-1 - uy * d) * g;
      vz = vz * (1 - g) - uz * d * g - 0.05 * smooth(-0.2, 0.1, z);
      const c = S.curl * smooth(tip + 0.46, tip, y);
      vx -= Math.sign(x) * c * 0.36 * Math.min(1, Math.abs(x) * 2);
      vz -= Math.sign(z - cz + 0.1) * c * 0.12;
      const l = Math.hypot(vx, vy, vz) || 1;
      vx /= l;
      vy /= l;
      vz /= l;
      const p = outside([x + vx * ds, y + vy * ds, z + vz * ds], lift);
      [x, y, z] = p;
      pts.push(p);
    }
    const L = [0];
    for (let i = 1; i < pts.length; i++)
      L.push(
        L[i - 1] +
          Math.hypot(
            pts[i][0] - pts[i - 1][0],
            pts[i][1] - pts[i - 1][1],
            pts[i][2] - pts[i - 1][2],
          ),
      );
    const res = [];
    let k = 0;
    for (let i = 0; i < POINTS; i++) {
      const t = Math.pow(i / (POINTS - 1), 1.25) * L.at(-1);
      while (k < L.length - 2 && L[k + 1] < t) k++;
      const w = L[k + 1] > L[k] ? clamp((t - L[k]) / (L[k + 1] - L[k])) : 0,
        a = pts[k],
        b = pts[Math.min(k + 1, pts.length - 1)];
      res.push([lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)]);
    }
    return res;
  };
  const zone = (p) => {
      const az = Math.abs(Math.atan2(p[0], p[2] - cz)),
        h = p[1] - hairline(az);
      return az < 1.0 && h < 0.32 && p[1] > 0.4
        ? az < 0.62 && h < 0.17 && rnd() < S.wisp
          ? 2
          : 1
        : 0;
    },
    path = (p, l, j, z) => (z ? fringe(p, l, j, z === 2) : fall(p, l, j));
  for (let i = 0; i < 340; i++) {
    const p = root(),
      l = 0.35 + 0.65 * rnd(),
      z = zone(p);
    roots.push([...p, z]);
    near.push(path(p, l, [rnd() - 0.5, rnd() - 0.5], z));
  }
  for (let i = 0; i < count; i++) {
    const p = root(),
      z = zone(p),
      layer = Math.pow(rnd(), 0.75),
      stray = rnd() < 0.03,
      j = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5],
      own = path(p, layer, j, z);
    let b = 0,
      bd = 99;
    roots.forEach((r, k) => {
      const d =
        (r[0] - p[0]) ** 2 +
        (r[1] - p[1]) ** 2 +
        (r[2] - p[2]) ** 2 +
        (r[0] > S.part !== p[0] > S.part ? 9 : 0) +
        (r[3] !== z ? 9 : 0);
      if (d < bd) {
        bd = d;
        b = k;
      }
    });
    const c = near[b],
      tone = clamp(0.5 + (rnd() - 0.5) * 0.7 + (((b * 37) % 11) / 11 - 0.5) * 0.5);
    for (let k = 0; k < POINTS; k++) {
      const t = k / (POINTS - 1),
        m = stray || bd > 8 ? 0 : (z === 2 ? 0.42 : 0.6) * Math.pow(t, 1.1),
        w = (stray ? 0.09 : 0.024) * t;
      for (let a = 0; a < 3; a++)
        out[(i * POINTS + k) * 4 + a] = lerp(own[k][a], c[k][a] + j[a] * 0.11, m) + j[a] * w;
      out[(i * POINTS + k) * 4 + 3] = stray ? -tone - 0.001 : Math.floor(tone * 63) + layer * 0.99;
    }
  }
  return { data: out, count };
}
