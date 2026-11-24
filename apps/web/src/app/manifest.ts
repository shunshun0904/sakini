import type { MetadataRoute } from "next";

/** ホーム画面に追加したときの名前とアイコン（Android や PC の Chrome など。iPhone は apple-icon.png を使う） */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sakini — 次世代マッチングアプリ",
    short_name: "Sakini",
    description: "出会う前に、あなたのAIとお相手のAIが先に話す、次世代マッチングアプリ。",
    lang: "ja",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f9f9",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/sakini-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/sakini-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/sakini-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
