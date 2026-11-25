import { Card, PageTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { recordOperatorAction } from "@/lib/audit";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { ReferralButtons } from "./referral-buttons";

/** 見る期間（日） */
const DAYS = 90;

const STATUS_LABELS: Record<string, string> = {
  onboarding: "登録中",
  waitlisted: "待機中",
  active: "利用中",
  paused: "お休み中",
  banned: "利用停止",
  deleted: "退会",
};

const REASON_LABELS: Record<string, string> = { device: "同じ端末", ip: "同じ通信元" };

type Person = { user_id: string; display_name: string | null; status: string; created_at: string };

/**
 * 同じ端末・通信元（設計判断 100）：別々のアカウントが、同じ端末（Android の端末 ID）や通信元（IP）を
 * 使っていないかを見る。値は鍵付きのハッシュで残しているので、元の端末 ID や IP は出さない。
 * 紹介した人と分け合っていた招待は、特典を止めてここに出す（確かめて、渡すか取り消す）
 */
export default async function AdminSharedAccountsPage() {
  const { operator, admin } = await requireOperatorPage();
  const [groupsResult, heldResult] = await Promise.all([
    admin.rpc("admin_shared_signals", { p_days: DAYS }),
    admin
      .from("referrals")
      .select("invitee_id, inviter_id, held_at, held_reason")
      .eq("status", "held")
      .order("held_at", { ascending: true })
      .limit(200),
  ]);
  if (groupsResult.error) throw groupsResult.error;
  if (heldResult.error) throw heldResult.error;
  const groups = groupsResult.data ?? [];
  const held = heldResult.data ?? [];

  const ids = [
    ...new Set([
      ...groups.flatMap((g) => g.user_ids),
      ...held.flatMap((h) => [h.invitee_id, h.inviter_id]),
    ]),
  ];
  const people = new Map<string, Person>();
  for (let from = 0; from < ids.length; from += 100) {
    const { data, error } = await admin
      .from("profiles")
      .select("user_id, display_name, status, created_at")
      .in("user_id", ids.slice(from, from + 100));
    if (error) throw error;
    for (const p of data ?? []) people.set(p.user_id, p);
  }
  await recordOperatorAction(admin, operator.id, {
    action: "view_shared_accounts",
    detail: { groups: groups.length, heldReferrals: held.length },
  });

  const devices = groups.filter((g) => g.kind === "device");
  const networks = groups.filter((g) => g.kind === "ip");

  return (
    <div className="space-y-6">
      <PageTitle
        title="同じ端末・通信元"
        lead={`直近${DAYS}日に、別々のアカウントが同じ端末や通信元を使っていないかを見ます（紹介の特典目当ての自作自演などを見つけるため）。端末の ID や IP アドレスは、元に戻せない形で残しているので、ここには出しません。`}
      />

      <section className="space-y-3" aria-labelledby="held">
        <h2 id="held" className="text-lg font-bold">
          止めた紹介の特典（{held.length}件）
        </h2>
        {held.length === 0 ? (
          <Alert>止めている紹介はありません。</Alert>
        ) : (
          <ul className="space-y-2">
            {held.map((h) => (
              <li key={h.invitee_id}>
                <Card className="space-y-2 text-sm">
                  <p>
                    招待した人：
                    <PersonName person={people.get(h.inviter_id)} />
                    　招待された人：
                    <PersonName person={people.get(h.invitee_id)} />
                  </p>
                  <p className="text-xs text-muted">
                    {(h.held_reason ?? "")
                      .split(",")
                      .map((r) => REASON_LABELS[r] ?? r)
                      .join("・")}
                    {h.held_at ? `・${formatDateTime(h.held_at)} に止めた` : ""}
                  </p>
                  <ReferralButtons inviteeId={h.invitee_id} />
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SignalGroups
        id="devices"
        title="同じ端末を使うアカウント"
        note="同じ端末で複数のアカウントを使うのは、規約で禁止しています。家族で1台を使っている場合もあるので、登録の時期や年齢確認の書類と合わせて確かめてください。"
        groups={devices}
        people={people}
      />
      <SignalGroups
        id="networks"
        title="同じ通信元（IP）のアカウント"
        note="同じ家や職場の回線、携帯電話の回線（多くの人が同じ IP を使う）では、別の人でも同じになります。端末と合わせて見るための手がかりです。"
        groups={networks}
        people={people}
      />
    </div>
  );
}

function SignalGroups({
  id,
  title,
  note,
  groups,
  people,
}: {
  id: string;
  title: string;
  note: string;
  groups: { group_key: string; user_ids: string[]; users: number; last_seen_at: string }[];
  people: Map<string, Person>;
}) {
  return (
    <section className="space-y-3" aria-labelledby={id}>
      <h2 id={id} className="text-lg font-bold">
        {title}（{groups.length}組）
      </h2>
      <p className="text-sm text-muted">{note}</p>
      {groups.length === 0 ? (
        <Alert>見つかっていません。</Alert>
      ) : (
        <ul className="space-y-2">
          {groups.map((g) => (
            <li key={g.group_key}>
              <Card className="space-y-1 text-sm">
                <p className="text-xs text-muted">
                  {g.users}人・最後に使われた日時 {formatDateTime(g.last_seen_at)}
                </p>
                <ul className="space-y-0.5">
                  {g.user_ids.map((userId) => (
                    <li key={userId}>
                      <PersonName person={people.get(userId)} />
                    </li>
                  ))}
                </ul>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PersonName({ person }: { person: Person | undefined }) {
  if (!person) return <span className="text-muted">（見つかりません）</span>;
  return (
    <span>
      <span className="font-bold">{person.display_name ?? "（未設定）"}</span>
      <span className="text-xs text-muted">
        {" "}
        {STATUS_LABELS[person.status] ?? person.status}・{formatDateTime(person.created_at)} 登録・
        {person.user_id.slice(0, 8)}
      </span>
    </span>
  );
}
