// テスト（jest-expo）。pnpm は node_modules/.pnpm/ の下に置くので、変換する対象の判定にそれを含める。
// 書体のパッケージ（@expo-google-fonts。.pnpm の下では @expo-google-fonts+名前）も ESM なので変換する（設計判断 155）
module.exports = {
  preset: "jest-expo",
  transformIgnorePatterns: [
    "node_modules/(?!(?:\\.pnpm/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|expo-.*|@expo-google-fonts[/+].*|react-navigation|@react-navigation/.*))",
  ],
  testPathIgnorePatterns: ["/node_modules/", "/dist/"],
  // 区切りの良い所で改行する文字を、画面のテストでは入れない（理由は jest.setup.js）
  setupFiles: ["<rootDir>/jest.setup.js"],
  // React Native の部品は、最初に使ったときに読み込み・変換される。CI（変換のキャッシュがなく、
  // テストを並列に動かす）では、その時間が各ファイルの最初のテストに乗り、既定の5秒を超えることがある
  testTimeout: 30_000,
};
