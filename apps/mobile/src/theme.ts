/** 色と余白（Web の apps/web/src/app/globals.css の色とそろえる。ティール × チャコール） */
export const colors = {
  canvas: "#f6f9f9",
  surface: "#ffffff",
  ink: "#2c3135",
  muted: "#6a7378",
  line: "#e1e9e8",
  brand: "#0e7c76",
  brandStrong: "#0a5f5b",
  brandSoft: "#e0f2f0",
  ok: "#1f7a55",
  okSoft: "#e3f3ec",
  warn: "#8a5a12",
  warnSoft: "#fdf3dc",
  danger: "#b3362a",
  dangerSoft: "#fbe5e2",
  white: "#ffffff",
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const font = {
  small: 13,
  body: 15,
  lead: 16,
  title: 24,
} as const;
