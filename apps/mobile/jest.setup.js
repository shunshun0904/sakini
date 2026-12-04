/* global jest */
// テストのたびに、はじめに読み込む（jest.config.js の setupFiles）。
// 区切りの良い所でだけ改行する文字（src/components/text.tsx の PhraseText。設計判断 186）は、まとまりの中に
// 見えない WORD JOINER を入れて出す。画面のテストは見た目の文言で探し、「出ていないこと」も文言で確かめる
// （支払いへの道がないことなど）ため、テストでは入れない。入れる動きは phrase-text.test.tsx と
// @sakini/shared のテストで、本物で確かめる
jest.mock("@sakini/shared", () => ({
  ...jest.requireActual("@sakini/shared"),
  joinWithinPhrases: (text) => text,
}));
