import { setServicePhase } from "./helpers";

/**
 * E2E の前に、サービスの段階を正式公開（料金あり）にそろえる（DB の初期値は事前登録）。
 * 事前登録・β版の画面は phase.spec.ts で確かめ、終わったら正式公開に戻す。
 */
export default async function globalSetup(): Promise<void> {
  await setServicePhase("live");
}
