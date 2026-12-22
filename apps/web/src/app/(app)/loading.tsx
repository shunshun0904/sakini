import { AppLoading } from "@/components/app-loading";

/** 押した直後に出す、読み込み中の枠（設計判断 239。形は components/app-loading.tsx が決める） */
export default function Loading() {
  return <AppLoading />;
}
