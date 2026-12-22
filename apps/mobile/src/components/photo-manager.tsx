import {
  MAX_PHOTOS,
  OWN_PHOTO_TEXT,
  REVIEW_STATUS_LABELS,
  withFirstPhoto,
  type ReviewStatus,
} from "@sakini/shared";
import { useState } from "react";
import { ActivityIndicator, Image, Pressable, View } from "react-native";
import type { PickResult } from "@/lib/images";
import type { OwnPhoto, PhotoResult } from "@/lib/profile";
import { font, makeStyles, radius, space, useColors, type Palette } from "@/theme";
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
 * 自分の写真の一覧・追加・1枚目の選択・削除（Web の onboarding/profile/photo-manager.tsx と同じ）。
 * 写真は撮影か、端末の写真から選ぶ。運営の確認を通った写真だけをお相手に見せる
 */
export function PhotoManager({
  initialPhotos,
  onPick,
  onUpload,
  onMakeFirst,
  onRemove,
  onOpenSettings,
  onChange,
}: {
  initialPhotos: OwnPhoto[];
  onPick: (source: "camera" | "library") => Promise<PickResult>;
  /** 整えて送り、いま並んでいる写真の後ろに登録する */
  onUpload: (uri: string, photos: readonly OwnPhoto[]) => Promise<PhotoResult>;
  onMakeFirst: (photo: OwnPhoto) => Promise<boolean>;
  onRemove: (photo: OwnPhoto) => Promise<boolean>;
  onOpenSettings: () => void;
  /** 写真を足したり消したり、並びを変えたりしたときに、新しい一覧を受け取る（枚数の表示に使う） */
  onChange?: (photos: OwnPhoto[]) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [photos, setPhotos] = useState(initialPhotos);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState<{ canAskAgain: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  /** 削除してよいかを確かめている写真 */
  const [confirming, setConfirming] = useState<string | null>(null);
  const confirmingIndex = photos.findIndex((p) => p.id === confirming);
  const confirmingPhoto = photos[confirmingIndex];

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
    const result = await onUpload(picked.image.uri, photos);
    if (result.ok) update([...photos, result.photo]);
    else setError(result.message);
    setBusy(false);
  }

  async function makeFirst(photo: OwnPhoto) {
    setError(null);
    setBusy(true);
    if (await onMakeFirst(photo)) update(withFirstPhoto(photos, photo.id));
    else setError(OWN_PHOTO_TEXT.makeFirstFailed);
    setBusy(false);
  }

  async function remove(photo: OwnPhoto) {
    setError(null);
    setBusy(true);
    if (await onRemove(photo)) {
      update(photos.filter((p) => p.id !== photo.id));
      setConfirming(null);
    } else setError(OWN_PHOTO_TEXT.removeFailed);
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
                <View style={[styles.frame, photo.id === confirming && styles.frameChosen]}>
                  {photo.signedUrl ? (
                    <Image
                      source={{ uri: photo.signedUrl }}
                      style={styles.image}
                      accessibilityLabel={`プロフィール写真 ${index + 1}`}
                    />
                  ) : null}
                  {index === 0 ? <Text style={styles.first}>{OWN_PHOTO_TEXT.first}</Text> : null}
                </View>
                <Text
                  style={[styles.status, { backgroundColor: tone.background, color: tone.text }]}
                >
                  {REVIEW_STATUS_LABELS[photo.reviewStatus]}
                </Text>
                {/* 承認されなかった写真は、お相手に出ないので選べない */}
                {index > 0 && photo.reviewStatus !== "rejected" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={OWN_PHOTO_TEXT.makeFirstLabel(index + 1)}
                    disabled={busy}
                    onPress={() => void makeFirst(photo)}
                    style={styles.action}
                  >
                    <Text style={styles.makeFirst}>{OWN_PHOTO_TEXT.makeFirst}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={OWN_PHOTO_TEXT.removeLabel(index + 1)}
                  disabled={busy}
                  onPress={() => {
                    setError(null);
                    setConfirming(photo.id);
                  }}
                  style={styles.action}
                >
                  <Text style={styles.remove}>{OWN_PHOTO_TEXT.remove}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : (
        <Muted>まだ写真はありません。</Muted>
      )}
      {photos.length > 1 ? <Muted>{OWN_PHOTO_TEXT.firstNote}</Muted> : null}
      {confirmingPhoto ? (
        <View style={styles.confirm}>
          <Text style={styles.confirmTitle}>{OWN_PHOTO_TEXT.confirm(confirmingIndex + 1)}</Text>
          <Muted>{OWN_PHOTO_TEXT.confirmNote}</Muted>
          <Button variant="danger" disabled={busy} onPress={() => void remove(confirmingPhoto)}>
            {OWN_PHOTO_TEXT.submit}
          </Button>
          <Button variant="text" disabled={busy} onPress={() => setConfirming(null)}>
            {OWN_PHOTO_TEXT.cancel}
          </Button>
        </View>
      ) : null}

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
  frameChosen: { borderWidth: 2, borderColor: colors.danger },
  first: {
    position: "absolute",
    top: 6,
    left: 6,
    color: colors.white,
    backgroundColor: colors.brand,
    fontSize: 12,
    fontWeight: "700",
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    overflow: "hidden",
  },
  image: { width: "100%", height: "100%" },
  status: {
    alignSelf: "flex-start",
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    overflow: "hidden",
    fontSize: 12,
  },
  // 指で押し間違えないよう、縦に広げる
  action: { alignSelf: "flex-start", paddingVertical: space.xs, minHeight: 32 },
  makeFirst: {
    color: colors.brandStrong,
    fontSize: 12,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  confirm: {
    gap: space.md,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  confirmTitle: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  remove: { color: colors.muted, fontSize: 12, textDecorationLine: "underline" },
}));
