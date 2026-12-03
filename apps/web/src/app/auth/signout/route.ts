import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/lib/auth";
import { HttpError } from "@/lib/http";
import { redirectToPath } from "@/lib/redirect-response";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** POST /auth/signout：ログアウトしてトップへ戻る */
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof HttpError) return new NextResponse(null, { status: 403 });
    throw error;
  }
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  return redirectToPath("/", 303);
}
