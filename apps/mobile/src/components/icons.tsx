import Svg, { Circle, Path } from "react-native-svg";

/** 線のアイコン（Web の apps/web/src/components/icons.tsx と同じ形。設計判断 117）。飾りなので読み上げない */
type IconProps = { color: string; size?: number; filled?: boolean };

function Icon({
  color,
  size = 24,
  filled = false,
  children,
}: IconProps & { children: React.ReactNode }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? color : "none"}
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {children}
    </Svg>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <Icon {...props} filled={false}>
      <Path d="M3 10.5 12 3l9 7.5" />
      <Path d="M5 9.5V20h5v-6h4v6h5V9.5" />
    </Icon>
  );
}

/** さがす（設計判断 122）の虫めがね */
export function SearchIcon(props: IconProps) {
  return (
    <Icon {...props} filled={false}>
      <Circle cx="11" cy="11" r="6.5" />
      <Path d="m16 16 4.5 4.5" />
    </Icon>
  );
}

export function HeartIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <Path d="M12 20s-7.5-4.6-9.2-9.3C1.7 7.6 3.8 4.5 7 4.5c2 0 3.3 1.1 5 3 1.7-1.9 3-3 5-3 3.2 0 5.3 3.1 4.2 6.2C19.5 15.4 12 20 12 20Z" />
    </Icon>
  );
}

export function ChatIcon(props: IconProps) {
  return (
    <Icon {...props} filled={false}>
      <Path d="M4 5.5h16v10H9l-5 4v-14Z" />
    </Icon>
  );
}

export function UserIcon(props: IconProps) {
  return (
    <Icon {...props} filled={false}>
      <Circle cx={12} cy={8} r={4} />
      <Path d="M4 20c1.2-3.8 4.3-6 8-6s6.8 2.2 8 6" />
    </Icon>
  );
}

export function SparkleIcon(props: IconProps) {
  return (
    <Icon {...props} filled={false}>
      <Path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7Z" />
      <Path d="M19 15.5c.3 1.6 1 2.3 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5Z" />
    </Icon>
  );
}

/** 済んだ印（あなたのAIを作るときの段。Web の CheckIcon と同じ形） */
export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props} filled={false}>
      <Path d="m5 12.5 4.5 4.5L19 7.5" />
    </Icon>
  );
}
