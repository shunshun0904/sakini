import Link from "next/link";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { OPERATOR_ACTION_LABELS } from "@/lib/audit";
import { formatDateTime } from "@/lib/format";

/**
 * 運営者の操作の記録（設計判断 85）。新しい順に200件。?user=利用者ID で、その人への操作だけにできる。
 * 記録は追記だけで、ここからも消せない
 */
export default async function AuditPage(props: PageProps<"/admin/audit">) {
  const { admin } = await requireOperatorPage();
  const { user } = await props.searchParams;
  const userId = typeof user === "string" && z.uuid().safeParse(user).success ? user : null;

  let query = admin
    .from("operator_audit_log")
    .select("id, operator_id, action, target_type, target_id, target_user_id, detail, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  if (userId) query = query.eq("target_user_id", userId);
  const { data: rows, error } = await query;
  if (error) throw error;

  const operatorIds = [
    ...new Set((rows ?? []).map((r) => r.operator_id).filter((id): id is string => Boolean(id))),
  ];
  const { data: emails, error: emailError } =
    operatorIds.length > 0
      ? await admin.rpc("get_user_emails", { p_user_ids: operatorIds })
      : { data: [], error: null };
  if (emailError) throw emailError;
  const emailById = new Map((emails ?? []).map((e) => [e.user_id, e.email]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="操作の記録"
        lead="運営が見たもの（身分証と自撮り、通報されたメッセージ、注意のメッセージ、AIどうしの会話、AIの様子）と、変えたもの（審査・通報の対応・利用停止・非表示・提供エリア・段階・お知らせ）を、新しい順に200件まで出します。中身は残していません。"
      />
      {userId ? (
        <Alert tone="info" title="この利用者への操作だけを出しています">
          <span className="break-all">{userId}</span>
          <Link href="/admin/audit" className="ml-2 underline">
            すべて出す
          </Link>
        </Alert>
      ) : null}
      {(rows ?? []).length === 0 ? (
        <Alert tone="ok">記録はまだありません。</Alert>
      ) : (
        <ol className="space-y-2">
          {(rows ?? []).map((row) => (
            <li key={row.id}>
              <Card className="space-y-1 text-sm">
                <p className="font-bold">
                  {OPERATOR_ACTION_LABELS[row.action as keyof typeof OPERATOR_ACTION_LABELS] ??
                    row.action}
                </p>
                <p className="text-xs text-muted">
                  {formatDateTime(row.created_at)}・
                  {row.operator_id
                    ? (emailById.get(row.operator_id) ?? row.operator_id)
                    : "運営のスクリプト"}
                </p>
                {row.target_type ? (
                  <p className="break-all text-xs">
                    {row.target_type === "report" && row.target_id ? (
                      <Link href={`/admin/reports/${row.target_id}`} className="underline">
                        通報 {row.target_id}
                      </Link>
                    ) : (
                      `${row.target_type} ${row.target_id ?? ""}`
                    )}
                  </p>
                ) : null}
                {row.target_user_id ? (
                  <p className="break-all text-xs">
                    利用者：
                    <Link href={`/admin/audit?user=${row.target_user_id}`} className="underline">
                      {row.target_user_id}
                    </Link>
                  </p>
                ) : null}
                {row.detail && Object.keys(row.detail as object).length > 0 ? (
                  <p className="break-all font-mono text-xs text-muted">
                    {JSON.stringify(row.detail)}
                  </p>
                ) : null}
              </Card>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
