// テスト（jest-expo）。pnpm は node_modules/.pnpm/ の下に置くので、変換する対象の判定にそれを含める
module.exports = {
  preset: "jest-expo",
  transformIgnorePatterns: [
    "node_modules/(?!(?:\\.pnpm/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|expo-.*|react-navigation|@react-navigation/.*))",
  ],
  testPathIgnorePatterns: ["/node_modules/", "/dist/"],
};
