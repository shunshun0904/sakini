import type { Metadata } from "next";

/**
 * リンクを LINE や X に貼ったときの絵（設計判断 246）。絵は scripts/render-link-images.mjs で作り、
 * public/share に置く（リクエストのたびに作らない）。題と説明は書かず、画面の title・description を使う
 */
const IMAGES = {
  top: { url: "/share/top.jpg", alt: "Sakini：出会う前に、AIどうしが話しておく。" },
  trial: { url: "/share/try.jpg", alt: "あなたのAIは、どんな話し方？" },
  invite: { url: "/share/invite.jpg", alt: "Sakiniに招待されました" },
} as const;

export function linkPreview(image: keyof typeof IMAGES): Pick<Metadata, "openGraph" | "twitter"> {
  return {
    openGraph: {
      type: "website",
      siteName: "Sakini",
      locale: "ja_JP",
      images: [{ ...IMAGES[image], width: 1200, height: 630, type: "image/jpeg" }],
    },
    twitter: { card: "summary_large_image" },
  };
}
