import type { BottomTabBarProps } from "expo-router/tabs";
import { createContext, useEffect, useState, type ComponentType } from "react";
import { Animated, Pressable, View } from "react-native";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useTabState } from "@/lib/tab-state";
import { columnStyle, makeStyles, useColors } from "@/theme";
import { ChatIcon, HeartIcon, HomeIcon, SearchIcon, UserIcon } from "./icons";
import { Text } from "./text";

/** タブの中の画面か（画面の外枠は、下の安全な領域をタブに任せる） */
export const InsideTabs = createContext(false);

type IconComponent = ComponentType<{ color: string; size?: number; filled?: boolean }>;

/** タブ（ルートの名前 → 名前とアイコン）。Web の下のタブと同じ並び（マイページの代わりに設定） */
export const TAB_ITEMS: Record<string, { label: string; icon: IconComponent }> = {
  index: { label: "ホーム", icon: HomeIcon },
  discover: { label: "さがす", icon: SearchIcon },
  proposals: { label: "お相手", icon: HeartIcon },
  messages: { label: "メッセージ", icon: ChatIcon },
  settings: { label: "設定", icon: UserIcon },
};

/**
 * 画面下のタブ（設計判断 117）。選んでいるタブの後ろに光の札があり、タブを切り替えると札がすべって移る。
 * 登録の手続きが済むまでは出さない。端末で「動きを減らす」がオンなら、すべらせずに移す
 */
export function TabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const colors = useColors();
  const styles = useStyles();
  const { visible, unread } = useTabState();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  // 動きの値は、はじめに一度だけ作る（描くたびに作り直さない）
  const [offset] = useState(() => new Animated.Value(0));
  const tabWidth = state.routes.length > 0 ? width / state.routes.length : 0;

  useEffect(() => {
    const to = state.index * tabWidth;
    if (reduced || tabWidth === 0) {
      offset.setValue(to);
      return;
    }
    const spring = Animated.spring(offset, {
      toValue: to,
      speed: 16,
      bounciness: 7,
      useNativeDriver: true,
    });
    spring.start();
    return () => spring.stop();
  }, [state.index, tabWidth, reduced, offset]);

  if (!visible) return null;

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      <View
        style={styles.row}
        accessibilityRole="tablist"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {tabWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.indicator, { width: tabWidth, transform: [{ translateX: offset }] }]}
          >
            <View style={styles.indicatorGlow} />
            <View style={styles.indicatorPill} />
          </Animated.View>
        ) : null}
        {state.routes.map((route, index) => {
          const item = TAB_ITEMS[route.name];
          if (!item) return null;
          const focused = index === state.index;
          const badge = route.name === "messages" && unread > 0 ? unread : 0;
          const onPress = () => {
            const event = emitter.emit({
              type: "tabPress",
              target: route.key,
              canPreventDefault: true,
            });
            if (!focused && !event.defaultPrevented) navigateToTab(route.key);
          };
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={badge > 0 ? `${item.label}（未読${badge}件）` : item.label}
              onPress={onPress}
              style={styles.tab}
            >
              <TabIcon
                icon={item.icon}
                color={focused ? colors.brandText : colors.muted}
                focused={focused}
                filled={focused && route.name === "proposals"}
                reduced={reduced}
              />
              <Text style={[styles.label, focused && { color: colors.brandText }]}>
                {item.label}
              </Text>
              {badge > 0 ? (
                <View style={styles.badge} accessibilityElementsHidden>
                  <Text style={styles.badgeLabel}>{badge > 99 ? "99+" : badge}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** タブのアイコン。選んだときに少し弾む */
function TabIcon({
  icon: Icon,
  color,
  focused,
  filled,
  reduced,
}: {
  icon: IconComponent;
  color: string;
  focused: boolean;
  filled: boolean;
  reduced: boolean;
}) {
  const [scale] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!focused || reduced) return;
    scale.setValue(0.82);
    const spring = Animated.spring(scale, {
      toValue: 1,
      speed: 18,
      bounciness: 12,
      useNativeDriver: true,
    });
    spring.start();
    return () => spring.stop();
  }, [focused, reduced, scale]);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Icon color={color} size={24} filled={filled} />
    </Animated.View>
  );
}

const useStyles = makeStyles((colors) => ({
  // すりガラスの代わりに、半透明の面とふち
  bar: {
    backgroundColor: colors.glass,
    borderTopColor: colors.glassLine,
    borderTopWidth: 1,
    paddingTop: 6,
  },
  // 大きい画面では、タブをスマホの幅で中央に置く（バーの地は画面いっぱい。設計判断 187）
  row: { ...columnStyle, flexDirection: "row" },
  indicator: { position: "absolute", top: 0, bottom: 0, left: 0, paddingHorizontal: 10 },
  indicatorGlow: {
    position: "absolute",
    top: -7,
    alignSelf: "center",
    width: 32,
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.glow1,
    shadowColor: colors.glow1,
    shadowOpacity: 0.9,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  indicatorPill: {
    flex: 1,
    borderRadius: 16,
    backgroundColor: colors.brandSoft,
    borderWidth: 1,
    borderColor: colors.glassLine,
  },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, height: 56 },
  label: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  badge: {
    position: "absolute",
    top: 4,
    left: "52%",
    minWidth: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: colors.brand,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: "center",
  },
  badgeLabel: { color: colors.white, fontSize: 10, fontWeight: "800", lineHeight: 16 },
}));
