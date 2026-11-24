import type { Metadata } from "next";
import Link from "next/link";
import { EMAIL_CHANGE_TEXT, PATHS, PROFILE_STATUS_LABELS, isInServiceFlow } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { DeleteAccount } from "./delete-account";
import { EmailChange } from "./email-change";
import { SettingsToggles } from "./settings-toggles";

export const metadata: Metadata = { title: "設定" };

export default async function SettingsPage() {
  const { user, state } = await requirePageAccess(PATHS.settings);
  const profile = state.profileRow;
  const canPause = profile.status === "active" || profile.status === "paused";

  return (
    <div className="space-y-6">
      <PageTitle title="設定" />

      <Card className="space-y-1 text-sm">
        <p className="text-muted">ログイン中のメールアドレス</p>
        <p className="font-bold">{user.email}</p>
        <p className="pt-2 text-muted">状態</p>
        <p className="font-bold">{PROFILE_STATUS_LABELS[profile.status]}</p>
      </Card>

      <section className="space-y-2">
        <h2 className="text-lg font-bold">{EMAIL_CHANGE_TEXT.title}</h2>
        <EmailChange currentEmail={user.email ?? null} pendingEmail={user.new_email ?? null} />
      </section>

      {isInServiceFlow(state.profile) ? (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">プロフィール</h2>
          <Card className="divide-y divide-line p-0">
            <Link href={PATHS.profile} className="block px-5 py-4">
              プロフィール（質問票）と写真の編集
            </Link>
            {state.hasActivePersona || state.profile.questionnaire_completed_at ? (
              <Link href={PATHS.agent} className="block px-5 py-4">
                あなたのAIの確認・作り直し
              </Link>
            ) : null}
            <Link href={PATHS.area} className="block px-5 py-4">
              お住まいの地域
            </Link>
          </Card>
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-lg font-bold">通知とお相手探し</h2>
        <SettingsToggles
          emailNotifications={profile.email_notifications}
          paused={profile.status === "paused"}
          canPause={canPause}
        />
      </section>

      <section className="space-y-2">
        <form action="/auth/signout" method="post">
          <button
            type="submit"
            className="w-full rounded-full border border-line bg-surface py-3 font-bold"
          >
            ログアウト
          </button>
        </form>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold">退会</h2>
        <DeleteAccount />
      </section>
    </div>
  );
}
