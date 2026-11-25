import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { inviteCodes } from "@/lib/invite-code";
import { useSession } from "@/lib/services";

/**
 * 招待リンク（https://<サイト>/invite/<コード>）でアプリを開いたとき（設計判断 99）。
 * コードを覚えてから、ログインしていればホーム、していなければログインへ移る。
 * 覚えたコードは、登録の同意の画面の「招待コード」に入る
 */
export default function InviteScreen() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const { session } = useSession();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    void inviteCodes.remember(typeof code === "string" ? code : "").finally(() => {
      if (active) setSaved(true);
    });
    return () => {
      active = false;
    };
  }, [code]);

  if (!saved) return null;
  return <Redirect href={session ? "/" : "/login"} />;
}
