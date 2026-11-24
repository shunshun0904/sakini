// テスト（jest-expo）。pnpm は node_modules/.pnpm/ の下に置くので、変換する対象の判定にそれを含める
module.exports = {
  preset: "jest-expo",
  transformIgnorePatterns: [
    "node_modules/(?!(?:\\.pnpm/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|expo-.*|react-navigation|@react-navigation/.*))",
  ],
  testPathIgnorePatterns: ["/node_modules/", "/dist/"],
  // React Native の部品は、最初に使ったときに読み込み・変換される。CI（変換のキャッシュがなく、
  // テストを並列に動かす）では、その時間が各ファイルの最初のテストに乗り、既定の5秒を超えることがある
  testTimeout: 30_000,
};
