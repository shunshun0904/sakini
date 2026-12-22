import type { Metadata } from "next";
import Link from "next/link";
import { PATHS } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { SignOutForm } from "@/components/sign-out-form";

export const metadata: Metadata = { title: "ご利用いただけません" };

export default function UnavailablePage() {
  return (
    <div className="space-y-6">
      <PageTitle title="現在、このアカウントはご利用いただけません" />
      <Card>
        <p className="text-sm">
          お心当たりがない場合は、
          <Link href={PATHS.contact} className="text-brand-strong underline">
            お問い合わせ
          </Link>
          からご連絡ください。
        </p>
      </Card>
      <SignOutForm action="/auth/signout">
        <button
          type="submit"
          className="w-full rounded-full border border-line bg-surface py-3 font-bold"
        >
          ログアウト
        </button>
      </SignOutForm>
    </div>
  );
}
