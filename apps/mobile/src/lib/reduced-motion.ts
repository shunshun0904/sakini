import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * 端末で「視差効果を減らす」（動きを減らす）がオンか（設計判断 116・117）。
 * オンなら、すべる・弾むなどの動きをせず、すぐに最後の形を見せる
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}
