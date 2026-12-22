/**
 * 読み込み中の枠の1つ（設計判断 239）。灰色の面が、CSS だけでゆっくり明滅する（globals.css の skeleton）。
 * 画像や JavaScript は使わない。飾りなので、読み上げは枠をまとめる側（components/app-loading.tsx）で1回だけ行う。
 * 角の丸みは className と重ねると順番で負けるので、rounded で渡す
 */
export function Skeleton({
  className = "",
  rounded = "rounded-xl",
}: {
  className?: string;
  rounded?: string;
}) {
  return <span className={`skeleton block ${rounded} ${className}`} />;
}
