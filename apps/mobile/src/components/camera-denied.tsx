import { Button, Notice } from "./ui";

/** カメラを使えないときの案内（年齢確認の撮影と、写真の追加で使う） */
export function CameraDenied({
  canAskAgain,
  onOpenSettings,
}: {
  canAskAgain: boolean;
  onOpenSettings: () => void;
}) {
  return (
    <>
      <Notice tone="warn" title="カメラを使えません">
        {canAskAgain
          ? "撮影するには、カメラの使用を許可してください。"
          : "端末の設定で、Sakini にカメラの使用を許可してください。"}
      </Notice>
      {canAskAgain ? null : (
        <Button variant="secondary" onPress={onOpenSettings}>
          端末の設定を開く
        </Button>
      )}
    </>
  );
}
