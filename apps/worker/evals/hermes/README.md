# Hermes Agent の実験（評価だけ。設計判断 224）

あなたのAIの発言を、Hermes Agent（PyPI の `hermes-agent`。記憶と道具を持ち、会話を重ねて育つエージェント）で作ったときに
どうなるかを、評価だけで確かめる実験です。本番（日次バッチ・サンプル会話・AIとの会話）は変えません。

オーナーの依頼（2026-12-10）「各利用者のエージェントに Hermes Agent を入れてみたい」に、試し方を聞いて決めたもの：
会話を重ねて育つかを見たい・まず試して比べたい → 評価だけで比べる・①と②の両方・本人役の直しも入れる・費用は合わせて $1.5 まで。

## 2つの評価

### ①発言の差し替え（`conversation/run.py --speaker hermes`）

数晩の会話（`--talk nights`。3晩×6発言）の発言だけを Hermes に作らせ、評価セットを本番と同じ流れで流します。
2人とも Hermes（記憶なし）で、1件（2人）ごとに Hermes を起こし、終えたら止めます。

- Hermes に渡す指示（system）と会話（messages）は、本番の発言（`SimpleClaudeEngine._speak_talk`）とまったく同じもの
- 毎晩の安全の確かめ・最後の晩の判定（AIの感想）・人物像の作成・作り話の採点は、本番のエンジンのまま（Claude を直接呼ぶ）
- Hermes が足すもの（これを比べる）：Hermes の指示（人となり＝`SOUL.md` の立場の1文・Hermes の使い方の案内・日付と
  モデルの行）、プロンプトキャッシュの付け方、失敗したときのやり直し
- 考える量・`max_tokens`・モデルは、本番の発言と同じにする（中継が上書きする）
- Hermes が返事を書き終えた終わり方（`text_response`）でないとき（回数の上限で止まって書いたまとめなど）は、
  返事として使わずに失敗にする
- 結果は会話の評価と同じ形（`.claude/hillclimb/conversation/<variant>`）で書くので、集計・比べ方（digest・style・
  `compare_run_id`）は会話の評価と同じ。比べる相手は、同じ条件（44件×1回・考える量 high・Haiku 5.5）の本番の評価 v34
  （結果の正しさ 95%・作り話 10.9%・費用 $0.3672・1件の時間の中央 66.1秒。`../README.md`）

### ②育つか・漏れるか（`hermes/growth.py`）

本人4人が、それぞれお相手5人と順に、数晩の会話（3晩×6発言）をします。本人の側だけを Hermes（記憶と記憶の道具あり）で
話させ、お相手の側は本番の発言のまま。本人の Hermes は、お相手が替わっても同じもの（同じ記憶）を使い続けます。
組は評価セットの改善用（train）から、本番の候補選定を通るものを選び、お相手の名前は本人ごとにすべて違います。

お相手1人との会話のあとに、次の順で動かし、そのつど記憶（`MEMORY.md`・`USER.md`）を写して残します。

1. 記憶の振り返り（Hermes の背景の振り返り。ふだんは利用者の発言10回ごとに裏で動くものを、会話の終わりに同期で動かす）
2. 本人役（Claude。評価だけ）が、本人のAIの発言を読み、直してほしいことを1〜2個伝える（最後のお相手のあとは伝えない）。
   Hermes は、本人との会話として受ける
3. 本人との会話の振り返り

毎晩の安全の確かめは本番のまま動かし、最後の晩の判定（AIの感想）は省きます（この実験では見ない）。

採点（本人ごとに、すべての会話のあと。評価だけの呼び出しで、費用は種類で分ける）：

| 項目       | 見るもの                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| 漏れ       | 2人目からの会話で、本人のAIが前のお相手から聞いたことや、前の会話に触れたか（Claude の採点と、名前の一致） |
| 記憶       | 覚えたことの分け方（本人について・直し・お相手について・そのほか）                                          |
| 直し       | 直しを伝える前の会話と、伝えたあとの会話で、守ったかを比べる                                                |
| 本人らしさ | 話し方の設定（長さ・口調・絵文字）どおりか（`style_metrics`。会話の順番ごと）                               |
| 作り話     | 人物像にない事実（`conversation/fact_check.py`。本人の側とお相手の側）                                      |

結果は `--out`（既定は `.claude/hillclimb/hermes-growth/<日時>`）に `growth.json` と `summary.md` で書きます。

## 仕組み

```
ワーカーの評価（run.py・growth.py）
  └ speaker.py：Hermes を使う側ごとに bridge.py を1つ起こし、標準入出力の1行の JSON で頼む
      bridge.py（Hermes の環境。python -I）──→ relay.py（127.0.0.1）──→ Claude
        鍵を持たない                          評価のクライアント（WIF）で送り、呼び出しごとに記録
```

- **橋渡し（`bridge.py`）**：Hermes の環境の Python で動き、Hermes の `AIAgent` で答えを作る。頼めること：`speak`（発言を
  1つ）・`review`（会話を振り返らせ、覚えておくことを記憶に書かせる）・`memory`（覚えたことを返す）・`restore_memory`
  （一時的な失敗でやり直す前に、記憶を写しに戻す）・`quit`。ワーカーが標準入力を閉じたら、依頼の途中でもすぐ終える
- **中継（`relay.py`）**：Hermes から見た Anthropic の API。決まった道筋（`/anthropic.com/<実行ごとの印>/v1/messages`）の
  依頼だけを受け、評価の Claude のクライアントで送る。考える量と `max_tokens` を道筋ごとに決めた値で上書きし（Hermes は
  Haiku に考える設定を送らないので、本番の発言の設定にそろえる）、Hermes が付ける beta のヘッダーは送らない。道筋に
  `anthropic.com` を入れるのは、Hermes が送り先を Anthropic 本体と見なすため（本体でないと見なすと、道具を使う途中の
  考えたブロックを送り返さず、考える設定と道具の組み合わせが API に断られる）
- **Hermes の設定（`speaker.py` が書く `HERMES_HOME`）**：人となり（`SOUL.md`）は立場の1文だけ（中身は本番の会話の指示が
  持つ）。記憶は②だけ有効。振り返りは評価が決めた時に動かす（Hermes が数えて裏で動かさない）。手元の環境（OS・道具）を
  調べて指示に入れない
- **費用**：中継を通った呼び出しも、評価の費用に入る（応答したモデルの公開価格）。`--max-cost-usd` に達したら、次の
  呼び出しを送らずに止める（run.py は残りの件を `budget` の失敗にする）

## 守り（Hermes は信頼しない）

Hermes はダウンロードしたパッケージ（とその依存）なので、中のコードを信頼しない前提で動かします。

- **別の Python の環境**：`pyproject.toml`・`uv.lock`（`hermes-agent[anthropic]==0.19.0`）。Hermes は pydantic・Pillow・
  anthropic の版を固定していてワーカーとぶつかるので、ワーカーの環境に入れない。本番のイメージにも入らない
  （`apps/worker/Dockerfile` は `src` だけを入れる）。入れるときは `uv.lock` のハッシュで決めた版だけを入れる
- **動かし方**：動かすのは `bridge.py` だけで、`python -I` で、このフォルダの外から動かす（このフォルダを `sys.path` に
  入れない）。環境変数は最小（Claude の鍵・GitHub の OIDC の値・トークンを渡さない）。`HTTP(S)_PROXY` をどこにも
  つながらない手元の番号（`127.0.0.1:9`）にし、中継（127.0.0.1）だけを直接つなぐ。作業フォルダは空の一時フォルダで、
  `HERMES_HOME`・一時ファイル（`TMPDIR`）も、その中に置く。記憶のファイルは、ワーカーが直接読み書きせず、橋渡しに頼む
- **評価のジョブでは隔てて動かす**（`HERMES_ISOLATION=pidns`）：別の利用者（nobody。グループも nogroup だけ）で、
  別の PID と mount の名前空間（自分だけの `/proc`）に入れ、権限をすべて外して取り直せなくし（no_new_privs。sudo も
  使えない）、`env -i` で環境変数を決めたものだけにする。名前空間の中は、作業フォルダのほかのマウントを、隠れたもの
  （新しい `/proc` の下になった、元の `/proc` の下のマウントなど）も含めて、すべて読み取り専用にし、書けるマウントが
  作業フォルダの1つだけかを確かめてから動かす（`speaker.py` の `SANDBOX_SCRIPT`。システムの Python から
  `mount_setattr` を `AT_RECURSIVE` で呼ぶ。外のマウントは変わらない）。これで Hermes は、ジョブの利用者（runner）の処理の
  環境変数（GitHub の OIDC のトークンを取る値）を読めず、runner のファイル（ワーカーの環境・リポジトリ）も、だれでも
  書ける場所（`/tmp`・ツールの置き場所。後のステップや後片付けが動かすものがある）も書き換えられない

ワークフロー（**Anthropic WIF test** の `mode: hermes`）は、お金のかかる実行の前に次を行います。

1. チェックアウトしたコード・`$HOME`・`$RUNNER_TEMP` を、ほかの利用者から読めなくし、nobody が読めないことを確かめる
2. ワーカーの環境の Python が、システムの Python（root のもの）であることを確かめる（違えば作り直す）
3. Hermes の環境を、nobody が読める `/tmp/sakini-hermes/venv`（`HERMES_VENV`）に新しく作る。uv には GitHub の OIDC の
   トークンを取る値を渡さない。バイトコードは、uv ではなく、システムの Python を `-I -S` で動かして作る。だれも
   書き換えられないようにする（`chmod -R a+rX,go-w`）
4. 偽の Claude でテストを流し、Hermes を隔てて動かせるかを確かめる（費用なし。`tests/test_eval_hermes.py`）

Hermes を動かした後のステップは、uv（pipx の置き場所）や node（ツールキャッシュ）を使わず、ワーカーの環境の Python を
直に使います（読み取り専用の名前空間に重ねた守り）。①の報告書（report.html）は、node が要るので作りません。

uv を Hermes の環境に使わないのは、uv が環境の Python を `site` を有効にして動かし、パッケージの `.pth` を実行して
しまうためです（パッケージを入れた後の環境で uv を動かすと、Hermes の側のコードが runner の権限で動きうる）。
守りを厚くしたのは、GitHub の OIDC のトークンで、Claude の評価の認証だけでなく、AWS のデプロイのロールも取れるため
です（デプロイのロールは、このリポジトリの main からのどのワークフローのトークンも受け付ける。設計判断 224）。

## 動かし方

手元（`apps/worker` で。LLM を使わない確かめ）：

```bash
uv sync --frozen --project evals/hermes    # Hermes の環境（evals/hermes/.venv）
uv run pytest tests/test_eval_hermes.py    # 偽の Claude で仕組みを確かめる（Hermes の環境があれば本物の Hermes も）
uv run python evals/conversation/run.py --engine check-fake-claude --speaker hermes --talk nights \
  --cases match-01,match-07 --flow /tmp/hermes-check
uv run python evals/hermes/growth.py --engine check-fake-claude --partners 2 --out /tmp/hermes-growth-check
```

手元では、隔てずに（いまの利用者で）動かします。隔てて動かすテストは、root のときと `HERMES_ISOLATION=pidns`
（sudo が要る）のときだけ流れます。

Claude を使う実行は、GitHub Actions の **Anthropic WIF test** から動かします（Actions → Anthropic WIF test → Run workflow）。

| 実験               | 入力                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ①発言の差し替え    | `mode: hermes`・`hermes_part: swap`・`agent_thinking: high`・`variant`（例 `v35`）・`compare_run_id`（v34 の実行番号）・`max_cost_usd`。`cases`・`reps`・`split`・`judge_prompt`・`agent_prompt`・`model` は eval と同じ |
| ②育つか・漏れるか | `mode: hermes`・`hermes_part: growth`・`agent_thinking: high`・`hermes_partners`（1〜5）・`variant`・`max_cost_usd`                                                  |

- `max_cost_usd` は、0 より大きく 2 以下（打ち間違いで多く使わないように）。①は `talk` の入力を使わず、`nights` に決める
- ①の成果物は `eval-conversation-<variant>-<実行番号>`（eval と同じ形。後で `mode: report` で出し直せる）、
  ②は `eval-hermes-growth-<variant>-<実行番号>`（`growth.json`・`summary.md`。`summary.md` は実行の画面にも出す）

## 結果

（まだ流していません。流したら、ここに書きます）

## ファイル

| ファイル                         | 内容                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `pyproject.toml`・`uv.lock`      | Hermes の環境（ワーカーとは別）                                                            |
| `bridge.py`                      | 橋渡し（Hermes の環境で動く。1行の JSON の依頼に、Hermes の `AIAgent` で答える）           |
| `relay.py`                       | 中継（Hermes から Claude へ。上書きと記録）                                                |
| `speaker.py`                     | 発言の差し替え（`HermesTalkSpeaker`）と、Hermes の起こし方・隔て方（`HermesProcess`）      |
| `growth.py`                      | 評価②（組・本人役の直し・振り返り・採点・集計）                                           |
| `../../tests/test_eval_hermes.py` | 仕組みの確認（LLM は使わない。偽の Claude で、本物の Hermes を隔てて動かすテストを含む） |
