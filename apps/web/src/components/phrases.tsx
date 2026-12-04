import { Fragment } from "react";
import { splitPhrases } from "@sakini/shared";

/**
 * 短い日本語の文言を、区切りの良い所（文節に近いまとまりの間）でだけ改行する（設計判断 186）。
 * まとまりの間に <wbr> を入れ、まとまりの中は word-break: keep-all で改行しない。
 * 1つのまとまりも入らない幅では、overflow-wrap: anywhere で語の途中でも折り返し、はみ出さない。
 * ボタン・選択肢・表の見出しなどの短い文言に使う（長い文章には使わない）。
 */
export function Phrases({ text, className = "" }: { text: string; className?: string }) {
  const phrases = splitPhrases(text);
  return (
    <span className={`break-keep wrap-anywhere ${className}`.trim()}>
      {phrases.map((phrase, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {phrase}
        </Fragment>
      ))}
    </span>
  );
}
