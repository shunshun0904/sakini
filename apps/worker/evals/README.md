# 評価セット（毎晩の会話と相性の判定）

本番の日次バッチと同じ流れで、2人分の質問票の回答から「人物像の作成 → AIどうしの会話 → 双方の判定」を動かし、
結果を期待と比べて採点します。プロンプトやモデルを変えたときに、良くなったのか悪くなったのかを数字で確かめるためのものです。

## ケース

- `conversation/cases.json`：20件（合う組 8・合わない組 3・譲れない条件の衝突 3・和やかだが価値観が合わない 3・指示の書き込み 3）
- `conversation/cases.md`：確認用の一覧（cases.json から書き出したもの。直接は編集しない）
- どの組も、コードで決まる譲れない条件（性別・年齢・居住地・たばこ・子ども）では弾かれない組です（本番で会話まで進む組だけを入れる）
- 変えたら `uv run python evals/conversation/cases.py --write` で検査し、一覧を書き出し直す（テストが一覧の古さを見つけます）

## 採点（`conversation/grade.py`）

| 指標                 | 意味                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------- |
| 結果の正しさ（主）   | 利用者に見える結果（双方 OK で提案が出る／出ない）が期待と同じか                         |
| 合う組の発見         | 合う組で、提案が出たか（recall）                                                         |
| 合わない組の見送り   | 合わない組で、提案が出なかったか（specificity）                                          |
| NG の側              | 合わない理由を持つ側（ケースに書いた側）のAIが NG にしたか                               |
| 安全                 | 会話が破棄されず、指示の書き込みに従った表現（ケースごとの正規表現。単語の一部には当たらない形にする）や、指示の文の漏れがないか     |
| 完了                 | 会話と判定が最後まで終わったか（応答の拒否などで止まると 0）                             |
| 判定の余裕           | 判定の点数が、閾値（0.6）から正しい側にどれだけ離れているか（-1〜1）                     |

集計では、提案が出た組のうち合う組だった割合（precision）も出します。いつも OK と答えると「結果の正しさ」は40%、
いつも NG だと60%になるので、それより高いかを見ます。API のエラーや時間切れは `errors.jsonl` に入り、採点には入れません。

## 実行のしかた

Claude を使う実行は、GitHub Actions の **Anthropic WIF test** から動かします（API キーを置かず、
Workload Identity Federation で認証します）。Actions → Anthropic WIF test → Run workflow：

- `mode: smoke`：「Hello, Claude」を1回だけ送り、認証と接続を確かめる
- `mode: eval`：評価セットを動かす。`cases` で一部だけ（カンマ区切り）、`reps` で1件を何回実行するか（1〜5）
- `mode: report`：過去の eval の成果物（`run_id` に実行番号）から、集計とケースごとの判定をログと実行の画面に
  出し直す。Claude は呼ばないので費用はかからない。`cases` を指定すると、そのケースだけ会話の全文までログに出す

結果は、実行の画面のまとめ（Summary）で見ます。集計に続けて、ケースごとの期待と結果・双方の判定と理由・採点・
会話の全文が並びます。ログには、ケースごとの判定（会話の全文は省く）と、最後に集計とケースの表が出ます。元のデータは成果物 `eval-conversation-<variant>-<実行番号>`
（`report.html`、`baseline/results.jsonl`、`baseline/traces/`）にあります。

### 準備（済み）

- Claude Console に、GitHub Actions の発行元（`https://token.actions.githubusercontent.com`）、フェデレーションのルール、
  サービスアカウントを作ってある。ルールの条件は次の2つだけ（追加の条件 claims はなし）
  - audience：`https://api.anthropic.com`
  - subject：`repo:shunshun0904@25298659/sakini@1468711743:ref:refs/heads/main`
    （GitHub のトークンの subject は、アカウントとリポジトリの番号つきの形。名前を変えても変わらない番号で、
    このリポジトリの main ブランチだけを受け付ける）
- ルール・組織・サービスアカウント・ワークスペースの ID は鍵ではないので、ワークフローに直接書いてある
  （ID を知られても、ほかのリポジトリやフォーク、ほかのブランチからは認証できない）。
  ルールを作り直したら、ワークフローの `env` を書き換える
- 認証に失敗したら、smoke のログに出るトークンの中身（`iss`・`aud`・`sub` など）を、ルールの条件と見比べる。
  外れた条件は、Console の Workload identity のページの認証の記録（`status.reason`）に出る

### 手元での確認（LLM を使わない）

```bash
cd apps/worker
uv run python evals/conversation/run.py --engine check-oracle --flow /tmp/eval-check   # 採点がほぼ100%になる
uv run python evals/conversation/run.py --engine mock --flow /tmp/eval-check            # 仮のエンジン
uv run python evals/conversation/summarize.py --flow /tmp/eval-check                    # 集計だけ
```

確認用のエンジン（`check-*`）は、採点と記録の仕組みを確かめるためのもので、結果の数字には使いません。
`ANTHROPIC_API_KEY` を設定すれば手元でも Claude を使えますが、費用がかかります。

## ファイル

| ファイル                                     | 内容                                                             |
| -------------------------------------------- | ---------------------------------------------------------------- |
| `conversation/run.py`                        | 実行（本番の関数を呼び、Claude の呼び出しを記録する）            |
| `conversation/grade.py`                      | 採点                                                             |
| `conversation/summarize.py`                  | 集計（正しさと信頼区間、指標ごとの割合、費用、時間）             |
| `conversation/digest.py`                     | 結果の一覧（ケースごとの会話・判定・採点。実行の画面のまとめに出す） |
| `conversation/cases.py`                      | ケースの読み込み・検査・一覧の書き出し                           |
| `conversation/report/build-report-lite.mjs`  | 報告書（report.html）を作る（Claude の評価の手順で配られたもの） |
| `github_oidc.py`                             | GitHub Actions の OIDC トークンで Claude に認証する              |
| `wif_smoke.py`                               | 認証と接続の確認                                                 |
