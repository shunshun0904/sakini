import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  ACQUAINTANCE_KINDS,
  ACQUAINTANCE_KIND_LABELS,
  ACQUAINTANCE_NAME_MAX_LENGTH,
  ACQUAINTANCE_TEXT,
  acquaintanceRequestSchema,
  type AcquaintanceItem,
  type AcquaintanceKind,
  type AcquaintanceRequest,
} from "@sakini/shared";
import { formatDate } from "@/lib/format";
import { font, makeStyles, radius, space } from "@/theme";
import { HelpLink } from "./help-link";
import {
  Button,
  Card,
  Field,
  Muted,
  Notice,
  RadioRow,
  SectionTitle,
  TextField,
  TextLink,
} from "./ui";
import { Text } from "./text";

type Props = {
  items: AcquaintanceItem[];
  /** 登録できる数（API の max） */
  max: number;
  /** 名前を登録し、登録したものを返す。できなかったら投げる（ApiError なら、その文言を出す） */
  onAdd: (body: AcquaintanceRequest) => Promise<AcquaintanceItem>;
  /** 登録を消す。できなかったら投げる（ApiError の not_found は、もう消えているものとして扱う） */
  onRemove: (item: AcquaintanceItem) => Promise<void>;
};

/**
 * 知り合いを避ける（設計判断 207。Web の /settings/acquaintances と同じ文言と流れ）。
 * データを受け取って描くだけ（読み込みと API は画面がする）。
 * 名前は符号にして残すので、一覧には種類と登録した日だけを出す（あなたにも名前は出ない）。
 * 同じ名前を登録した人がいるかどうかは、どこにも出さない。消すのは確かめてから
 */
export function AcquaintanceView({ items: initialItems, max, onAdd, onRemove }: Props) {
  const styles = useStyles();
  const [items, setItems] = useState(initialItems);
  const [kind, setKind] = useState<AcquaintanceKind>("workplace");
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remaining = Math.max(0, max - items.length);

  async function add() {
    const parsed = acquaintanceRequestSchema.safeParse({ kind, name });
    if (!parsed.success) {
      setNameError(parsed.error.issues[0]?.message ?? ACQUAINTANCE_TEXT.errors.empty);
      return;
    }
    setAdding(true);
    setNameError(null);
    setError(null);
    setNotice(null);
    try {
      const item = await onAdd(parsed.data);
      setItems((current) => [...current.filter((row) => row.id !== item.id), item]);
      setName("");
      setNotice(ACQUAINTANCE_TEXT.added);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : ACQUAINTANCE_TEXT.actionFailed);
    } finally {
      setAdding(false);
    }
  }

  function drop(id: string) {
    setItems((current) => current.filter((item) => item.id !== id));
    setConfirming(null);
    setNotice(ACQUAINTANCE_TEXT.removed);
  }

  async function remove(item: AcquaintanceItem) {
    setRemoving(item.id);
    setError(null);
    setNotice(null);
    try {
      await onRemove(item);
      drop(item.id);
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_found") {
        // ほかの端末で消したなど、もうない登録は一覧から外す
        drop(item.id);
      } else {
        setError(e instanceof ApiError ? e.message : ACQUAINTANCE_TEXT.actionFailed);
      }
    } finally {
      setRemoving(null);
    }
  }

  const busy = removing !== null;
  return (
    <View style={styles.stack}>
      <View style={styles.lead}>
        <Muted>{ACQUAINTANCE_TEXT.lead}</Muted>
        <HelpLink to="acquaintance" label={ACQUAINTANCE_TEXT.title} />
      </View>

      <View accessibilityLiveRegion="polite" style={styles.notices}>
        {notice ? <Notice tone="ok">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </View>

      <View style={styles.section}>
        <SectionTitle>{ACQUAINTANCE_TEXT.formTitle}</SectionTitle>
        <Card>
          {remaining === 0 ? (
            <Muted>{ACQUAINTANCE_TEXT.full}</Muted>
          ) : (
            <View style={styles.form}>
              <Field label={ACQUAINTANCE_TEXT.kindLegend}>
                <View accessibilityRole="radiogroup" style={styles.options}>
                  {ACQUAINTANCE_KINDS.map((value) => (
                    <RadioRow
                      key={value}
                      label={ACQUAINTANCE_KIND_LABELS[value]}
                      selected={kind === value}
                      onPress={() => setKind(value)}
                    />
                  ))}
                </View>
              </Field>
              <TextField
                label={ACQUAINTANCE_TEXT.nameLabel}
                help={ACQUAINTANCE_TEXT.hint}
                error={nameError}
                value={name}
                maxLength={ACQUAINTANCE_NAME_MAX_LENGTH}
                placeholder={ACQUAINTANCE_TEXT.namePlaceholder[kind]}
                autoComplete="off"
                autoCorrect={false}
                returnKeyType="done"
                onChangeText={(value) => {
                  setName(value);
                  setNameError(null);
                }}
                onSubmitEditing={() => void add()}
              />
              <Muted>{ACQUAINTANCE_TEXT.remaining(remaining)}</Muted>
              <Button loading={adding} disabled={!name.trim()} onPress={() => void add()}>
                {ACQUAINTANCE_TEXT.add}
              </Button>
            </View>
          )}
        </Card>
      </View>

      <View style={styles.section}>
        <SectionTitle>{ACQUAINTANCE_TEXT.listTitle}</SectionTitle>
        <Card>
          {items.length === 0 ? (
            <Muted>{ACQUAINTANCE_TEXT.empty}</Muted>
          ) : (
            items.map((item, index) => {
              const open = confirming === item.id;
              return (
                <View key={item.id} testID={`acquaintance-${item.id}`}>
                  {index > 0 ? <View style={styles.divider} /> : null}
                  <View style={styles.row}>
                    <View style={styles.rowText}>
                      <Text style={styles.kind}>{ACQUAINTANCE_KIND_LABELS[item.kind]}</Text>
                      <Muted>{ACQUAINTANCE_TEXT.registeredAt(formatDate(item.createdAt))}</Muted>
                    </View>
                    {open ? null : (
                      <TextLink
                        label={ACQUAINTANCE_TEXT.remove}
                        disabled={busy}
                        onPress={() => setConfirming(item.id)}
                      />
                    )}
                  </View>
                  {open ? (
                    <View style={styles.confirm}>
                      <Text style={styles.body}>{ACQUAINTANCE_TEXT.removeConfirm}</Text>
                      <Button
                        variant="danger"
                        loading={removing === item.id}
                        onPress={() => void remove(item)}
                      >
                        {ACQUAINTANCE_TEXT.remove}
                      </Button>
                      <Button variant="text" disabled={busy} onPress={() => setConfirming(null)}>
                        {ACQUAINTANCE_TEXT.cancel}
                      </Button>
                    </View>
                  ) : null}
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
  lead: { gap: space.sm },
  notices: { gap: space.sm },
  section: { gap: space.sm },
  form: { gap: space.md },
  options: { gap: space.sm },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
  },
  rowText: { flex: 1, gap: 2 },
  kind: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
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
