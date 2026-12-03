import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import { BLOCK_LIST_TEXT, listedName, type BlockListItem } from "@sakini/shared";
import { formatDate } from "@/lib/format";
import { font, makeStyles, radius, space } from "@/theme";
import { Button, Card, Muted, Notice, SectionTitle, TextLink } from "./ui";
import { Text } from "./text";

type Props = {
  blocks: BlockListItem[];
  hides: BlockListItem[];
  /** ブロックを解除する。できなかったら投げる（ApiError なら、その文言を出す） */
  onUnblock: (item: BlockListItem) => Promise<void>;
  /** さがすで非表示にした人を、表示に戻す */
  onUnhide: (item: BlockListItem) => Promise<void>;
  /** さがすで非表示にした人を、ブロックする */
  onBlock: (item: BlockListItem) => Promise<void>;
};

/** 確かめている操作（解除と、非表示にした人のブロック。表示に戻すのは確かめない） */
type Confirming = { kind: "unblock" | "block"; userId: string } | null;

function without(items: BlockListItem[], userId: string): BlockListItem[] {
  return items.filter((item) => item.userId !== userId);
}

/**
 * ブロックした人と、さがすで非表示にした人の一覧（設計判断 182。Web の /settings/blocks と同じ文言と流れ）。
 * データを受け取って描くだけ（読み込みと API は画面がする）。
 * ブロックの解除は確かめてから行う（終えた本マッチングと、期限切れになった提案は戻らない）。
 * 非表示は、すぐ表示に戻せる。知り合いと気づいたときのために、非表示にした人はブロックに替えられる
 */
export function BlockListView({ blocks: initialBlocks, hides: initialHides, ...actions }: Props) {
  const styles = useStyles();
  const [blocks, setBlocks] = useState(initialBlocks);
  const [hides, setHides] = useState(initialHides);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(userId: string, action: () => Promise<void>, after: () => void, done: string) {
    setPending(userId);
    setError(null);
    setNotice(null);
    try {
      await action();
      after();
      setConfirming(null);
      setNotice(done);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : BLOCK_LIST_TEXT.actionFailed);
    } finally {
      setPending(null);
    }
  }

  function unblock(item: BlockListItem) {
    void run(
      item.userId,
      () => actions.onUnblock(item),
      () => setBlocks((current) => without(current, item.userId)),
      BLOCK_LIST_TEXT.unblocked(item.displayName),
    );
  }

  function unhide(item: BlockListItem) {
    void run(
      item.userId,
      () => actions.onUnhide(item),
      () => setHides((current) => without(current, item.userId)),
      BLOCK_LIST_TEXT.unhidden(item.displayName),
    );
  }

  function blockHidden(item: BlockListItem) {
    void run(
      item.userId,
      () => actions.onBlock(item),
      () => {
        // ブロックすると、非表示の記録は消え、ブロックの一覧だけに出る
        setHides((current) => without(current, item.userId));
        setBlocks((current) => [
          { ...item, createdAt: new Date().toISOString() },
          ...without(current, item.userId),
        ]);
      },
      BLOCK_LIST_TEXT.blockedHidden(item.displayName),
    );
  }

  const busy = pending !== null;
  return (
    <View style={styles.stack}>
      <View accessibilityLiveRegion="polite" style={styles.notices}>
        {notice ? <Notice tone="ok">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </View>

      <View style={styles.section}>
        <SectionTitle>{BLOCK_LIST_TEXT.blocksTitle}</SectionTitle>
        <Muted>{BLOCK_LIST_TEXT.blocksLead}</Muted>
        <Card>
          {blocks.length === 0 ? (
            <Muted>{BLOCK_LIST_TEXT.blocksEmpty}</Muted>
          ) : (
            blocks.map((item, index) => {
              const open = confirming?.kind === "unblock" && confirming.userId === item.userId;
              return (
                <View key={item.userId} testID={`block-${item.userId}`}>
                  {index > 0 ? <View style={styles.divider} /> : null}
                  <View style={styles.row}>
                    <View style={styles.rowText}>
                      <Text style={styles.name} numberOfLines={1}>
                        {listedName(item.displayName)}
                      </Text>
                      <Muted>{BLOCK_LIST_TEXT.blockedAt(formatDate(item.createdAt))}</Muted>
                    </View>
                    {open ? null : (
                      <TextLink
                        label={BLOCK_LIST_TEXT.unblock}
                        disabled={busy}
                        onPress={() => setConfirming({ kind: "unblock", userId: item.userId })}
                      />
                    )}
                  </View>
                  {open ? (
                    <View style={styles.confirm}>
                      <Text style={styles.body}>
                        {BLOCK_LIST_TEXT.unblockConfirm(item.displayName)}
                      </Text>
                      <Button loading={pending === item.userId} onPress={() => unblock(item)}>
                        {BLOCK_LIST_TEXT.unblock}
                      </Button>
                      <Button variant="text" disabled={busy} onPress={() => setConfirming(null)}>
                        {BLOCK_LIST_TEXT.cancel}
                      </Button>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </Card>
      </View>

      <View style={styles.section}>
        <SectionTitle>{BLOCK_LIST_TEXT.hidesTitle}</SectionTitle>
        <Muted>{BLOCK_LIST_TEXT.hidesLead}</Muted>
        <Card>
          {hides.length === 0 ? (
            <Muted>{BLOCK_LIST_TEXT.hidesEmpty}</Muted>
          ) : (
            hides.map((item, index) => {
              const open = confirming?.kind === "block" && confirming.userId === item.userId;
              return (
                <View key={item.userId} testID={`hide-${item.userId}`}>
                  {index > 0 ? <View style={styles.divider} /> : null}
                  <View style={styles.row}>
                    <View style={styles.rowText}>
                      <Text style={styles.name} numberOfLines={1}>
                        {listedName(item.displayName)}
                      </Text>
                      <Muted>{BLOCK_LIST_TEXT.hiddenAt(formatDate(item.createdAt))}</Muted>
                    </View>
                  </View>
                  {open ? (
                    <View style={styles.confirm}>
                      <Text style={styles.body}>
                        {BLOCK_LIST_TEXT.blockHiddenConfirm(item.displayName)}
                      </Text>
                      <Button
                        variant="danger"
                        loading={pending === item.userId}
                        onPress={() => blockHidden(item)}
                      >
                        {BLOCK_LIST_TEXT.blockHidden}
                      </Button>
                      <Button variant="text" disabled={busy} onPress={() => setConfirming(null)}>
                        {BLOCK_LIST_TEXT.cancel}
                      </Button>
                    </View>
                  ) : (
                    <View style={styles.links}>
                      <TextLink
                        label={BLOCK_LIST_TEXT.unhide}
                        disabled={busy}
                        onPress={() => unhide(item)}
                      />
                      <TextLink
                        label={BLOCK_LIST_TEXT.blockHidden}
                        disabled={busy}
                        onPress={() => setConfirming({ kind: "block", userId: item.userId })}
                      />
                    </View>
                  )}
                </View>
              );
            })
          )}
        </Card>
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.xl },
  notices: { gap: space.sm },
  section: { gap: space.sm },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
  },
  rowText: { flex: 1, gap: 2 },
  name: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  links: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space.xl,
    rowGap: space.sm,
    paddingBottom: space.md,
  },
  confirm: {
    gap: space.sm,
    borderRadius: radius.lg,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.md,
    marginBottom: space.md,
  },
  body: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
}));
