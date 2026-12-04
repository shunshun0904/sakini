import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InviteCard } from "@/components/invite-card";
import { Phrases } from "@/components/phrases";
import { Button, ButtonLink } from "@/components/ui/button";
import { ChoiceOption } from "@/components/ui/field";

describe("短い文言を区切りの良い所でだけ改行する（設計判断 186）", () => {
  it("まとまりの間に <wbr> を入れ、まとまりの中は改行しない（keep-all）。入らない幅でははみ出さない", () => {
    const html = renderToStaticMarkup(createElement(Phrases, { text: "リンクをコピー" }));
    expect(html).toBe('<span class="break-keep wrap-anywhere">リンクを<wbr/>コピー</span>');
  });

  it("文字だけのボタン・リンクのボタンにも使い、中身が文字でなければそのまま出す", () => {
    const button = renderToStaticMarkup(
      createElement(Button, { type: "button" }, "ログイン用のリンクを送る"),
    );
    expect(button).toContain("ログイン用の<wbr/>リンクを<wbr/>送る");

    const link = renderToStaticMarkup(
      createElement(
        ButtonLink,
        // children は3つ目の引数で渡す（型は children を必須にしているため、props の型だけ合わせる）
        { href: "/agent" } as ComponentProps<typeof ButtonLink>,
        "あなたのAIのサンプル会話をシェアする",
      ),
    );
    expect(link).toContain("あなたの<wbr/>AIの<wbr/>サンプル会話を<wbr/>シェアする");

    const element = renderToStaticMarkup(
      createElement(Button, { type: "button" }, createElement("span", null, "そのまま")),
    );
    expect(element).toContain("<span>そのまま</span>");
    expect(element).not.toContain("<wbr/>");
  });

  it("質問票の選択肢は「グルメ・／カフェ」のように区切る（語の途中では改行しない）", () => {
    const props = {
      type: "checkbox" as const,
      name: "hobbies",
      value: "gourmet",
      checked: false,
      onChange: () => {},
      label: "グルメ・カフェ",
    };
    const html = renderToStaticMarkup(createElement(ChoiceOption, props));
    expect(html).toContain("グルメ・<wbr/>カフェ");
    expect(html).toContain("gap-3 px-4");

    // 2列に並べる小さめの選択肢は、文字と余白を詰める
    const compact = renderToStaticMarkup(createElement(ChoiceOption, { ...props, compact: true }));
    expect(compact).toContain("gap-2 px-3 text-sm");
  });

  it("招待の2つのボタンは文字に区切りを入れず、文字より細く縮まない（入らなければ縦に積む）", () => {
    const html = renderToStaticMarkup(
      createElement(InviteCard, {
        summary: {
          code: "ABCD2345",
          url: "https://example.com/invite/ABCD2345",
          invited: { qualified: 0, pending: 0 },
          rewardedThisMonth: 0,
          monthlyLimit: 5,
          freeMonths: { pending: 0, applied: 0 },
          aiBonusUntil: null,
        },
        myKind: "free_month",
        aiBonusUntilLabel: null,
        phase: "live",
      }),
    );
    expect(html).toContain('<div class="flex flex-wrap gap-2">');
    for (const label of ["リンクをコピー", "友だちに送る"]) {
      expect(html).toMatch(
        new RegExp(
          `<button[^>]*class="[^"]*min-w-fit flex-1 whitespace-nowrap"[^>]*><span>${label}</span></button>`,
        ),
      );
    }
  });
});
