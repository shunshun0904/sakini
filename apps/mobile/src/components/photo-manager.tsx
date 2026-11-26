import { MAX_PHOTOS, REVIEW_STATUS_LABELS, type ReviewStatus } from "@sakini/shared";
import { useState } from "react";
import { ActivityIndicator, Image, Pressable, View } from "react-native";
import type { PickResult } from "@/lib/images";
import type { OwnPhoto, PhotoResult } from "@/lib/profile";
import { makeStyles, radius, space, useColors, type Palette } from "@/theme";
import { CameraDenied } from "./camera-denied";
import { Button, Muted, Notice } from "./ui";
import { Text } from "./text";

/** 確認の状態ごとの色（明暗に合わせる） */
function statusTone(colors: Palette, status: ReviewStatus): { background: string; text: string } {
  switch (status) {
    case "pending":
      return { background: colors.warnSoft, text: colors.warn };
    case "approved":
      return { background: colors.okSoft, text: colors.ok };
    case "rejected":
      return { background: colors.dangerSoft, text: colors.danger };
  }
}

/**
 * 自分の写真の一覧・追加・削除（Web の onboarding/profile/photo-manager.tsx と同じ）。
 * 写真は撮影か、端末の写真から選ぶ。運営の確認を通った写真だけをお相手に見せる
 */
export function PhotoManager({
  initialPhotos,
  onPick,
  onUpload,
  onRemove,
  onOpenSettings,
  onChange,
}: {
  initialPhotos: OwnPhoto[];
  onPick: (source: "camera" | "library") => Promise<PickResult>;
  /** 整えて送り、登録する（sortOrder は並びの位置） */
  onUpload: (uri: string, sortOrder: number) => Promise<PhotoResult>;
  onRemove: (photo: OwnPhoto) => Promise<boolean>;
  onOpenSettings: () => void;
  /** 写真を足したり消したりしたときに、新しい一覧を受け取る（枚数の表示に使う） */
  onChange?: (photos: OwnPhoto[]) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [photos, setPhotos] = useState(initialPhotos);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState<{ canAskAgain: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  function update(next: OwnPhoto[]) {
    setPhotos(next);
    onChange?.(next);
  }

  async function add(source: "camera" | "library") {
    setError(null);
    const picked = await onPick(source);
    if (picked.status === "denied") {
      setDenied({ canAskAgain: picked.canAskAgain });
      return;
    }
    setDenied(null);
    if (picked.status !== "picked") return;
    setBusy(true);
    const result = await onUpload(picked.image.uri, photos.length);
    if (result.ok) update([...photos, result.photo]);
    else setError(result.message);
    setBusy(false);
  }

  async function remove(photo: OwnPhoto) {
    setError(null);
    setBusy(true);
    if (await onRemove(photo)) update(photos.filter((p) => p.id !== photo.id));
    else setError("削除できませんでした。");
    setBusy(false);
  }

  return (
    <View style={styles.stack}>
      {photos.length > 0 ? (
        <View style={styles.grid}>
          {photos.map((photo, index) => {
            const tone = statusTone(colors, photo.reviewStatus);
            return (
              <View key={photo.id} style={styles.cell}>
                <View style={styles.frame}>
                  {photo.signedUrl ? (
                    <Image
                      source={{ uri: photo.signedUrl }}
                      style={styles.image}
                      accessibilityLabel={`プロフィール写真 ${index + 1}`}
                    />
                  ) : null}
                </View>
                <Text
                  style={[styles.status, { backgroundColor: tone.background, color: tone.text }]}
                >
                  {REVIEW_STATUS_LABELS[photo.reviewStatus]}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`プロフィール写真 ${index + 1} を削除`}
                  disabled={busy}
                  onPress={() => void remove(photo)}
                  hitSlop={space.sm}
                >
                  <Text style={styles.remove}>削除</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : (
        <Muted>まだ写真はありません。</Muted>
      )}

      {busy ? <ActivityIndicator color={colors.brand} /> : null}
      {photos.length < MAX_PHOTOS ? (
        <>
          <Button variant="secondary" disabled={busy} onPress={() => void add("camera")}>
            撮影して追加する
          </Button>
          <Button variant="text" disabled={busy} onPress={() => void add("library")}>
            写真から追加する
          </Button>
        </>
      ) : (
        <Muted>{`写真は${MAX_PHOTOS}枚までです。`}</Muted>
      )}
      {denied ? (
        <CameraDenied canAskAgain={denied.canAskAgain} onOpenSettings={onOpenSettings} />
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.md },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  cell: { width: "30%", gap: space.xs },
  frame: {
    aspectRatio: 1,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: colors.line,
  },
  image: { width: "100%", height: "100%" },
  status: {
    alignSelf: "flex-start",
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    overflow: "hidden",
    fontSize: 12,
  },
  remove: { color: colors.muted, fontSize: 12, textDecorationLine: "underline" },
}));
