import { bust, comb, POINTS } from "./figure.js";
/* 描き方：1回目で姿（肌・目・服・髪・まつげ）をやわらかい光で描き、2回目で走査線・にじみ・ごく軽い乱れをのせる。部品には頼らない（WebGL2 だけ） */
const LIB = `precision highp float; precision highp sampler2D;
uniform mat4 V; uniform mat3 H, B; uniform vec3 O, A, I, C2; uniform float Z, T, D, U, K, Q; // H 頭の向き B 体の向き O 置き場所 Z 大きさ A 印の色 I 線の色 C2 冷たい色 T 時刻 D 消え具合 U 息 K 線の細かさ Q 声
const vec3 PV = vec3(0., -.95, -.72), L1 = normalize(vec3(-.46, .62, .86)), L2 = normalize(vec3(.95, .12, .42));
float h1(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
vec3 pose(vec3 p, float w){ vec3 q = mix(p, H * (p - PV) + PV, w); q.y += U * .016 * (1. - w * .55); q.z += U * .012 * (1. - w); return B * q * Z + O; }
vec3 turn(vec3 n, float w){ return B * normalize(mix(n, H * n, w)); }
/* 現れる・消える：細い走査線が、上から順に太って面になる（顔が欠けて見えないように、破片にはしない） */
float gone(vec3 p){ if (D < .004) return 1.; float y = p.y * 40., r = h2(vec2(floor(p.x * 2.5 + h1(floor(y)) * 20.), floor(y))), a = clamp((1. - D / 1.25 - mix(.46, .02, smoothstep(-3., 1.3, p.y)) - r * .10) / .42, 0., 1.); return smoothstep(-.06, .06, a * 1.12 - .06 - abs(fract(y) - .5) * 2.); }
`;
const VS = `#version 300 es
${LIB} in vec4 t; in vec3 p, n, d0, d1, d2, d3, d4, d5, e0, e1, e2, e3, e4, e5; uniform float M[6]; uniform vec4 E; out vec3 vN, vV, vL; out vec4 vT; out float vY; // vL もとの形での場所（模様はここに貼る） vY 動いた後の高さ（走査線はこちらに引く）
void main(){ vY = 0.; if (E.w > 0.) { vec3 c = E.xyz + p * E.w; vL = p; vY = c.y; vT = vec4(0., 1., 1., 0.); vec3 w = pose(c, 1.); vN = turn(p, 1.); vV = vec3(0, 0, 16.) - w; gl_Position = V * vec4(w, 1.); return; }
  vec3 q = p + d0 * M[0] + d1 * M[1] + d2 * M[2] + d3 * M[3] + d4 * M[4] + d5 * M[5], m = n + e0 * M[0] + e1 * M[1] + e2 * M[2] + e3 * M[3] + e4 * M[4] + e5 * M[5];
  vL = p; vY = q.y; vT = t; vec3 w = pose(q, t.z); vN = turn(normalize(m), t.z); vV = vec3(0, 0, 16.) - w; gl_Position = V * vec4(w, 1.); }`;
const FS = `#version 300 es
${LIB} in vec3 vN, vV, vL; in vec4 vT; in float vY; out vec4 o; uniform int W; uniform vec2 G; uniform float N, SM, SK; uniform vec4 Y; // W 何を描くか：0 肌 1 服 2 歯 3 まつげ 4 目
float line(float y, float L){ float id = y * K, d = abs(fract(id) - .5) * 2., a = clamp(fwidth(id) * 1.3, .02, 1.), w = mix(.18, .98, clamp(L, 0., 1.)); return mix(1. - smoothstep(w - a, w + a, d), w, smoothstep(.55, 1.1, a)); }
void main(){
  vec3 n = normalize(vN), v = normalize(vV); bool back = !gl_FrontFacing; if (W != 4 && dot(n, v) < 0.) n = -n;
  if (back && D > .004) discard; float kp = gone(vec3(vL.x, vY, 0.)); float nv = clamp(dot(n, v), 0., 1.), k = smoothstep(-.30, 1., dot(n, L1)), f = smoothstep(-.25, 1., dot(n, L2)), rim = pow(1. - nv, 3.2);
  if (W == 4) { // 目：白目はまぶたの影で落とし、虹彩は暗めに。光の点は小さく2つ
    vec3 g = normalize(vec3(G, 1.)), q = normalize(vL); float a = acos(clamp(dot(q, g), -1., 1.)), ir = smoothstep(.655, .600, a), pu = smoothstep(.270, .205, a), limb = smoothstep(.40, .64, a), an = atan(q.y - g.y, q.x - g.x);
    float ray = .62 + .38 * vn(vec2(an * 7., 2.)) * (.6 + .4 * vn(vec2(an * 19., a * 14.))), lid = smoothstep(.62, .10, q.y), side = smoothstep(.98, .55, abs(q.x));
    vec3 wh = mix(I, vec3(1., .95, .90), .5) * (.30 + .40 * k) * mix(.42, 1., lid) * mix(.55, 1., side);
    vec3 iris = mix(vec3(.25, .165, .105), A * .40, .20) * (.42 + 1.15 * ray * smoothstep(.18, .50, a) * (.55 + .85 * smoothstep(.25, -.50, q.y - g.y))) * (1. - .72 * limb);
    vec3 c = mix(wh, iris * mix(.55, 1., lid), ir); c *= 1. - .94 * pu; vec2 h = q.xy - g.xy * .82;
    c += vec3(1., .985, .95) * (smoothstep(.115, .075, length((h - vec2(-.17, .19)) * vec2(1., .86))) * .95 + smoothstep(.055, .025, length(h - vec2(.17, -.15))) * .35);
    if (kp < .5 || D > .2) discard; o = vec4(c * .92, 1.); return; } // 現れる間は、閉じたまぶたのすき間から見えないようにする
  if (W == 3) { // まつげ：根もとが濃く、先へ向かって細い
    float s = vL.x < 0. ? -1. : 1., an = atan(vL.y - Y.x, (vL.x * s - Y.y)); float hair = .5 + .5 * sin(an * 58. + vT.x * 2.2 * s), up = smoothstep(-.02, .05, vL.y), al = smoothstep(1., .10, vT.x) * mix(.30, 1., up) * mix(1., smoothstep(.1, .8, hair), smoothstep(.12, .6, vT.x)); o = vec4(vec3(.018, .016, .018), al * .92 * kp); return; }
  if (W == 2) { if (kp < .5) discard; o = vec4(mix(I, vec3(1., .86, .78), .3) * (.46 - .30 * smoothstep(.04, .22, abs(vL.x))) * kp, 1.); return; } // 歯：正面だけほのかに見える
  if (W == 1) { // 服：白い立ち襟に細いタイ、ベスト、黒い上着。色は印の色（自分のAIは橙、お相手のAIは氷色）
    float x = abs(vL.x), y = vL.y, fr = smoothstep(-1.02, -.88, vL.z), edge = smoothstep(.72, .97, vT.x), sp = pow(max(dot(n, normalize(L1 + v)), 0.), 18.), fd = smoothstep(1.02, .50, length(vec2(x / 2.55, max(0., -1.55 - y) / 1.85)));
    float t0 = clamp((y + 3.36) / 1.62, 0., 1.1), wi = .66 * pow(t0, 1.18), wo = wi + .37 * smoothstep(-3.36, -2.40, y) * (1. - .34 * smoothstep(-2.16, -1.80, y)), px = fwidth(vL.x) + .004;
    float r = length(vec2(vL.x * .92, vL.z + .52)), nb = .60 + .05 * smoothstep(-.9, .1, vL.z), neck = smoothstep(nb + .02, nb - .02, r) * smoothstep(-1.90, -1.80, y), sh = max(neck, fr * smoothstep(wi + px, wi - px, x)), lp = fr * (1. - sh) * smoothstep(wo + px, wo - px, x) * smoothstep(-1.62, -1.74, y);
    float ve = -2.74 + 1.45 * x, vest = sh * (1. - neck) * smoothstep(ve + px * 2., ve - px * 2., y), tw = y > -1.66 ? mix(.060, .098, clamp((y + 1.66) / .18, 0., 1.)) : mix(.052, .120, clamp((-1.66 - y) / 1.05, 0., 1.)), tie = smoothstep(-1.10, -.96, vL.z) * smoothstep(tw + px, tw - px, x) * smoothstep(-1.435, -1.455, y) * (1. - vest);
    float ao = mix(.30, 1., vT.y), L = (.018 + .080 * k * k + .035 * f + .10 * sp) * ao; L *= mix(1., 1.40, lp);
    float Ls = (.10 + .34 * k + .07 * f) * mix(.25, 1., vT.y) * mix(1., .70, smoothstep(wi - .12, wi, x) * (1. - neck)) * mix(1., .66, smoothstep(tw + .10, tw, x) * fr * step(y, -1.47)); L = mix(L, Ls, sh); L = mix(L, (.030 + .125 * k * k + .05 * f + .12 * sp) * ao, vest);
    float ln = line(vL.y, L * 2.6), cut = fr * (1. - neck) * (smoothstep(.014 + px, .004, abs(x - wi)) * .40 + smoothstep(.011 + px, .003, abs(x - wo)) * .22 * smoothstep(-3.30, -2.6, y));
    cut += sh * (1. - neck) * smoothstep(.024 + px, .006, abs(y - ve)) * .30; float notch = fr * smoothstep(.011 + px, .003, abs(y + 2.20 - (x - wi) * .42)) * step(wi + .13, x) * step(x, wo) * .30;
    float bt = vest * (smoothstep(.034, .022, length(vec2(vL.x, y + 2.90))) + smoothstep(.034, .022, length(vec2(vL.x, y + 3.16)))), pin = fr * smoothstep(.050, .040, length(vec2(vL.x - .74, y + 2.62))) * smoothstep(.018, .028, length(vec2(vL.x - .74, y + 2.62)));
    vec3 c = mix(I, mix(I, A, .10), 1. - sh) * L * mix(.50, 1.45, ln) + I * (cut + notch) * (.28 + .5 * k); float tl = x / max(tw, .01); c = mix(c, mix(A, A * A, .45) * (.030 + .22 * k * k * (1. - .55 * tl * tl) + .05 * f + .10 * sp) * (1. - .55 * smoothstep(.024, .004, abs(y + 1.665 + x * x * 3.))) * mix(.7, 1.25, ln) + A * smoothstep(.80, .98, tl) * .10, tie);
    c += mix(I, A, .72) * rim * .34 * mix(.5, 1.2, ln) * (1. - sh * .7) + A * (edge * .85 + bt * .75 + pin * 1.1) * (.75 + .5 * Q); float al = fd * kp; if (al < .004) discard; o = vec4(c * al, al); return; }
  // 肌
  float ao = mix(.24, 1., pow(vT.y, .75)), ax = abs(vL.x), sc = vT.w;
  float bu = (ax - .118) / .425, bc = Y.z + .046 * sin(3.1416 * pow(clamp(bu, 0., 1.), 1.25)) - .036 * bu * bu, bt = .047 * smoothstep(-.06, .22, bu) * (1. - .70 * pow(clamp(bu, 0., 1.), 1.6)) * step(bu, 1.03);
  float hr = vL.z > -.35 && bt > .001 ? smoothstep(bt * 1.45, bt * .35, abs(vL.y - bc)) * (.60 + .40 * vn(vec2(ax * 60. - vL.y * 42., vL.y * 12. + ax * 16.))) * mix(.62, 1., smoothstep(0., .35, bu)) : 0.;
  float lx = ax / .214, lm = -.643 + .007 * lx * lx, lu = lm + .096 * (1. - pow(lx, 1.8)) + .010 * exp(-pow((ax - .046) / .028, 2.)) - .006 * exp(-pow(ax / .02, 2.)), ld = lm - .124 * pow(max(0., 1. - pow(lx, 2.1)), .80), lip = vL.z > .10 && lx < 1. ? smoothstep(lu + .010, lu - .012, vL.y) * smoothstep(ld - .014, ld + .014, vL.y) : 0.;
  float sp = pow(max(dot(n, normalize(L1 + v)), 0.), mix(14., 46., lip));
  float inside = back ? 1. : vL.z < .20 && vL.y < -.40 && ax < .32 ? smoothstep(.62, .20, vT.y) * smoothstep(-.25, .0, vL.z) : 0.; float L = (.15 + .56 * k + .19 * f) * ao + sp * mix(.09, .20, lip) * ao; L *= mix(1., .80, lip); L *= 1. - .74 * hr;
  float neck = smoothstep(-.95, -1.45, vL.y); L *= mix(1., .72, neck); L *= mix(1., .86, smoothstep(.36, .66, ax) * smoothstep(-.9, -.2, vL.y)); // こめかみと頬の外は、髪の影で少し暗く
  float ln = line(vY, L * 1.08); vec3 sk = mix(I, vec3(1., .79, .62), SK); sk = mix(sk, C2, .16 * smoothstep(.35, .95, f) * (1. - k)); sk = mix(sk * vec3(1.02, .74, .56), sk, smoothstep(.10, .62, L)); sk = mix(sk, vec3(1., .66, .54), .24 * exp(-pow((ax - .40) / .23, 2.) - pow((vL.y + .34) / .19, 2.))); sk = mix(sk, vec3(.98, .50, .43), .50 * lip);
  vec3 c = sk * L * mix(1. - SM, 1.06, ln); c = mix(c, vec3(.085, .030, .026), inside); c = mix(c, vec3(.030, .027, .026) * (.4 + k), sc); c += A * rim * .34 * (.7 + .4 * Q) * mix(.35, 1., ao) * (1. - sc); o = vec4(c * kp, kp); if (kp < .02) discard;
}`;
const HVS = `#version 300 es
${LIB} uniform sampler2D X; uniform float M1, PX; uniform mat3 HL; out vec3 vT, vO, vV; out vec4 vS; out vec3 vL; // HL 少し遅れてついてくる頭の向き
void main(){ int i = gl_VertexID >> 1; float s = float(gl_VertexID & 1) * 2. - 1.; vec4 a = texelFetch(X, ivec2(i, gl_InstanceID), 0), b = texelFetch(X, ivec2(max(i - 1, 0), gl_InstanceID), 0), c = texelFetch(X, ivec2(min(i + 1, ${POINTS - 1}), gl_InstanceID), 0);
  float t = float(i) / ${(POINTS - 1).toFixed(1)}, w = abs(a.w), tone = floor(w) / 63., layer = a.w < 0. ? 1. : fract(w); if (a.w < 0.) tone = w;
  vec3 p = a.xyz; float sway = t * t * .012; p.x += sin(T * .9 + p.y * 2. + float(gl_InstanceID % 17)) * sway; vec3 h = mix(H * (p - PV), HL * (p - PV), t * t) + PV; h.y += U * .016 * .45; vec3 q = B * h * Z + O; vec3 tg = B * H * normalize(c.xyz - b.xyz);
  vV = vec3(0, 0, 16.) - q; float wd = (a.w < 0. ? .0040 : .0092) * M1 * 1.12 * (1. - pow(t, 2.2)) * mix(.30, 1., smoothstep(0., .14, t)) * Z; wd = max(wd, PX * (a.w < 0. ? .55 : .8)); vec3 sd = normalize(cross(tg, normalize(vV)));
  vT = tg; vO = B * H * normalize(a.xyz - vec3(0., .12, -.66)); vS = vec4(s, t, tone, layer); vL = a.xyz; gl_Position = V * vec4(q + sd * s * wd, 1.); }`;
const HFS = `#version 300 es
${LIB} in vec3 vT, vO, vV, vL; in vec4 vS; out vec4 o; uniform float HB; // 現れるとき、頭の後ろの髪はあとから出す
void main(){ vec3 t = normalize(vT), v = normalize(vV), n = normalize(vO), h = normalize(L1 + v); if (gone(vL - vec3(0., dot(n, v) < 0. ? 3. : 0., 0.)) < .5) discard; float w = smoothstep(-.45, 1., dot(n, L1)), f = smoothstep(-.3, 1., dot(n, L2)), tl = dot(t, L1), d = sqrt(max(0., 1. - tl * tl));
  float th = dot(t, h) + (vS.z - .5) * .16 + .06, s1 = pow(sqrt(max(0., 1. - th * th)), 90.), s2 = pow(sqrt(max(0., 1. - (th - .22) * (th - .22))), 22.), face = smoothstep(-.15, .7, dot(n, h));
  float nv = dot(n, v), ao = mix(.20, 1., vS.w) * mix(.60, 1., smoothstep(0., .16, vS.y)) * mix(.55, 1., smoothstep(-1.15, -.2, vL.y)) * smoothstep(-.55, .25, nv); float L = HB * (.030 + .30 * w * d + .09 * f) * mix(.45, 1.55, vS.z) + (s1 * .60 + s2 * .13) * face * mix(.45, 1.25, vS.z);
  L *= ao * (1. - .35 * vS.x * vS.x); float rim = pow(1. - abs(nv), 2.6) * smoothstep(-.45, .05, nv); L *= .70 + .60 * vn(vec2(vS.x * 2.4 + vS.z * 97., vS.y * 5.)); float gl = clamp((s1 * .60 + s2 * .13) * face * 3., 0., 1.); vec3 c = mix(mix(I, A, .42), I, gl) * L + A * rim * .36 * mix(.4, 1.1, vS.z) * mix(.35, 1., vS.w) * (.8 + .3 * Q); o = vec4(c, 1.); }`;
const PVS = `#version 300 es
in vec2 p; out vec2 u; void main(){ u = p * .5 + .5; gl_Position = vec4(p, 0, 1); }`;
const PFS = `#version 300 es
precision highp float; in vec2 u; out vec4 o; uniform sampler2D X; uniform float T, N, J, Q; uniform vec2 Z; uniform vec3 A, I, C2; // N 雑音 J 乱れ Q 画素の比
float h1(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec4 tx(vec2 p){ return texture(X, clamp(p, 0., 1.)); }
void main(){ float tk = floor(T * 14.), row = floor(u.y * 120.), big = floor(u.y * 9. + h1(tk) * 3.); float s = (h2(vec2(row, tk)) - .5) * .004 * (N + J * 3.) + (h2(vec2(big, tk + 9.)) - .5) * .16 * J * step(.60, h2(vec2(big, tk + 4.)));
  vec2 q = u + vec2(s, 0.); float ch = .0010 + .0020 * N + .022 * J; vec4 a = tx(q), b = tx(q - vec2(ch, 0.)), c = tx(q + vec2(ch, 0.)); vec3 col = a.rgb * .86 + b.rgb * mix(vec3(1.), A, .75) * .17 + c.rgb * mix(vec3(1.), C2, .8) * .17;
  vec3 g = vec3(0.); float m = 0.; for (int i = 0; i < 14; i++) { float t = float(i) * 2.39996, r = sqrt(float(i) + .5) * .0135; vec4 y = tx(q + vec2(cos(t), sin(t)) * r * vec2(Z.y / Z.x, 1.)); g += y.rgb * y.rgb; m += y.a; } col += g / 14. * (.34 + .3 * J); m /= 14.;
  float y = gl_FragCoord.y / Q, sc = .5 + .5 * sin(y * 2.0944), near = smoothstep(0., .5, m); col *= .90 + .14 * sc; col *= .985 + .015 * sin(T * 31.);
  float bar = exp(-pow((u.y - fract(-T * .07)) * 7., 2.)); col *= 1. + .10 * bar; float gr = h2(floor(gl_FragCoord.xy / Q) + tk * 31.); col *= 1. + (gr - .5) * (.05 + .16 * N); col += I * step(.9965 - .006 * N, gr) * .16 * near;
  col = 1. - exp(-col * 1.62); float al = clamp(max(max(max(col.r, col.g), col.b) * 1.3, a.a), 0., 1.); o = vec4(col, al); }`;
const persp = (f, a, n, r) => {
  const t = 1 / Math.tan(f / 2),
    d = 1 / (n - r);
  return new Float32Array([
    t / a,
    0,
    0,
    0,
    0,
    t,
    0,
    0,
    0,
    0,
    (r + n) * d,
    -1,
    0,
    0,
    2 * r * n * d,
    0,
  ]);
};
const rot = (yaw, pitch, roll) => {
  const cy = Math.cos(yaw),
    sy = Math.sin(yaw),
    cx = Math.cos(pitch),
    sx = Math.sin(pitch),
    cr = Math.cos(roll),
    sr = Math.sin(roll),
    m = [
      [cy, 0, sy],
      [sx * sy, cx, -sx * cy],
      [-cx * sy, sx, cx * cy],
    ],
    z = [
      m[0].map((v, i) => cr * v - sr * m[1][i]),
      m[0].map((v, i) => sr * v + cr * m[1][i]),
      m[2],
    ];
  return new Float32Array([
    z[0][0],
    z[1][0],
    z[2][0],
    z[0][1],
    z[1][1],
    z[2][1],
    z[0][2],
    z[1][2],
    z[2][2],
  ]);
};
export const BONE = [0.902, 0.882, 0.835],
  EMBER = [1, 0.541, 0.122],
  ICE = [0.561, 0.78, 0.91];
export const REST = {
  t: 1,
  jaw: 0,
  smile: 0.42,
  round: 0,
  blink: -0.1,
  brow: 0.1,
  worry: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  lagYaw: 0,
  lagPitch: 0,
  turn: 0,
  x: 0,
  y: 0,
  z: 0,
  size: 1,
  gaze: [0, 0],
  noise: 0.3,
  gone: 0,
  jump: 0,
  voice: 0,
  breath: 0,
  warm: 0.52,
  accent: EMBER,
  ink: BONE,
  ice: ICE,
  hair: "bob",
};
export function createStage(cv, opt = {}) {
  const gl = cv.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    preserveDrawingBuffer: !!opt.keep,
  });
  if (!gl) return null;
  const sh = (t, s) => {
    const x = gl.createShader(t);
    gl.shaderSource(x, s);
    gl.compileShader(x);
    if (!gl.getShaderParameter(x, gl.COMPILE_STATUS))
      throw Error(
        gl.getShaderInfoLog(x) +
          s
            .split("\n")
            .map((l, i) => i + 1 + " " + l.slice(0, 90))
            .slice(0, 0),
      );
    return x;
  };
  const prog = (v, f) => {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, v));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const a = gl.getActiveUniform(p, i),
        k = a.name.replace("[0]", "");
      u[k] = gl.getUniformLocation(p, a.name);
    }
    return { p, u };
  };
  const F = bust(),
    P1 = prog(VS, FS),
    P2 = prog(HVS, HFS),
    P3 = prog(PVS, PFS),
    buf = (d, t = gl.ARRAY_BUFFER) => {
      const b = gl.createBuffer();
      gl.bindBuffer(t, b);
      gl.bufferData(t, d, gl.STATIC_DRAW);
      return b;
    };
  const attr = (pr, name, d, n, type = gl.FLOAT, norm = false) => {
    const l = gl.getAttribLocation(pr.p, name);
    if (l < 0) return;
    buf(d);
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, n, type, norm, 0, 0);
  };
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  attr(P1, "p", F.pos, 3);
  attr(P1, "n", F.nor, 3);
  attr(P1, "t", F.tone, 4, gl.UNSIGNED_BYTE, true);
  F.morph.forEach((m, i) => {
    attr(P1, "d" + i, m.p, 3);
    attr(P1, "e" + i, m.n, 3);
  });
  buf(F.index, gl.ELEMENT_ARRAY_BUFFER);
  const sv = [],
    si = [],
    a = 18,
    b = 28;
  for (let i = 0; i <= a; i++)
    for (let j = 0; j <= b; j++) {
      const t = (i / a) * Math.PI * 0.5,
        f = (j / b) * Math.PI * 2;
      sv.push(Math.sin(t) * Math.cos(f), Math.sin(t) * Math.sin(f), Math.cos(t));
      if (i < a && j < b) {
        const k = i * (b + 1) + j;
        si.push(k, k + b + 1, k + 1, k + 1, k + b + 1, k + b + 2);
      }
    }
  const vs = gl.createVertexArray();
  gl.bindVertexArray(vs);
  attr(P1, "p", new Float32Array(sv), 3);
  buf(new Uint16Array(si), gl.ELEMENT_ARRAY_BUFFER);
  const vh = gl.createVertexArray(),
    vq = gl.createVertexArray();
  gl.bindVertexArray(vq);
  attr(P3, "p", new Float32Array([-1, -1, 3, -1, -1, 3]), 2);
  gl.bindVertexArray(null);
  const wigs = {},
    wig = (name) =>
      (wigs[name] ||= (() => {
        const h = comb(F, name, opt.strands || 5600),
          t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, POINTS, h.count, 0, gl.RGBA, gl.FLOAT, h.data);
        for (const [k, v] of [
          [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
          [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        ])
          gl.texParameteri(gl.TEXTURE_2D, k, v);
        return { t, count: h.count };
      })());
  const tex = gl.createTexture(),
    rc = gl.createRenderbuffer(),
    rd = gl.createRenderbuffer(),
    fm = gl.createFramebuffer(),
    fb = gl.createFramebuffer(),
    MS = Math.min(opt.samples ?? 4, gl.getParameter(gl.MAX_SAMPLES));
  let w = 0,
    h = 0;
  const size = () => {
    if (w === cv.width && h === cv.height) return;
    w = cv.width;
    h = cv.height;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fm);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rc);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, MS, gl.RGBA8, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rc);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rd);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, MS, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rd);
  };
  const part = (u, name, id) => {
    const [, , s, c] = F.parts[name];
    gl.uniform1i(u.W, id);
    gl.drawElements(gl.TRIANGLES, c, gl.UNSIGNED_SHORT, s * 2);
  };
  return {
    gl,
    free() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
    draw(list, o = {}) {
      size();
      const fov = o.fov || 0.3,
        V = persp(fov, w / h, 8, 26),
        up = o.up ?? 0.62;
      V[14] += V[10] * -16;
      V[15] = 16;
      V[13] = V[5] * up; // 視点は z=16、up だけ下を見る
      gl.bindFramebuffer(gl.FRAMEBUFFER, fm);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const px = (2 * 16 * Math.tan(fov / 2)) / h;
      let nz = 0,
        jp = 0,
        lead = list[0];
      for (const s of list) {
        if (s.gone >= 1.25) continue;
        nz = Math.max(nz, s.noise);
        jp = Math.max(jp, s.jump);
        const Hm = rot(s.yaw, s.pitch, s.roll),
          Hl = rot(s.lagYaw, s.lagPitch, s.roll),
          Bm = rot(s.turn, 0, 0),
          hair = wig(s.hair);
        const base = (pr) => {
          gl.useProgram(pr.p);
          const u = pr.u;
          gl.uniformMatrix4fv(u.V, false, V);
          gl.uniformMatrix3fv(u.H, false, Hm);
          gl.uniformMatrix3fv(u.B, false, Bm);
          gl.uniform3f(u.O, s.x, s.y, s.z);
          gl.uniform1f(u.Z, s.size);
          gl.uniform1f(u.T, s.t);
          gl.uniform1f(u.D, s.gone);
          gl.uniform1f(u.U, s.breath);
          gl.uniform1f(u.K, o.lines || 46);
          gl.uniform1f(u.Q, s.voice);
          gl.uniform3fv(u.A, s.accent);
          gl.uniform3fv(u.I, s.ink);
          gl.uniform3fv(u.C2, s.ice);
          return u;
        };
        let u = base(P1);
        gl.uniform1fv(u.M, [s.jaw, s.smile, s.round, s.blink, s.brow, s.worry]);
        gl.uniform2fv(u.G, s.gaze);
        gl.uniform1f(u.N, s.noise);
        gl.uniform1f(u.SM, o.line ?? 0.42);
        gl.uniform1f(u.SK, s.warm);
        gl.uniform4f(u.Y, F.eyes[1][1], F.eyes[1][0], 0.285, 0);
        gl.disable(gl.BLEND);
        gl.bindVertexArray(vs);
        gl.uniform1i(u.W, 4);
        for (const e of F.eyes) {
          gl.uniform4f(u.E, ...e);
          gl.drawElements(gl.TRIANGLES, si.length, gl.UNSIGNED_SHORT, 0);
        }
        gl.bindVertexArray(vao);
        gl.uniform4f(u.E, 0, 0, 0, 0);
        part(u, "skin", 0);
        part(u, "teeth", 2);
        part(u, "coat", 1);
        if (!o.bald) {
          const q = base(P2);
          gl.uniformMatrix3fv(q.HL, false, Hl);
          gl.uniform1f(q.PX, px * 0.5);
          const c = Math.min(hair.count, o.strands || 1e9);
          gl.uniform1f(q.M1, Math.sqrt(hair.count / c));
          gl.uniform1f(q.HB, o.hairLight ?? 0.42);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, hair.t);
          gl.uniform1i(q.X, 0);
          gl.bindVertexArray(vh);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, POINTS * 2, c);
        }
        u = base(P1);
        gl.bindVertexArray(vao);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        part(u, "lash", 3);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fm);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.DEPTH_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(P3.p);
      const q = P3.u;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1f(q.T, lead.t);
      gl.uniform1f(q.N, nz);
      gl.uniform1f(q.J, jp);
      gl.uniform1f(q.Q, o.px || 2);
      gl.uniform2f(q.Z, w, h);
      gl.uniform3fv(q.A, EMBER);
      gl.uniform3fv(q.I, BONE);
      gl.uniform3fv(q.C2, ICE);
      gl.bindVertexArray(vq);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },
  };
}
