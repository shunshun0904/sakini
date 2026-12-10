"""Hermes Agent を、あなたのAIの発言に使えるかを試す評価（設計判断 224。本番には入らない）。

  relay.py    中継。Hermes が Claude を呼ぶ先（127.0.0.1）。評価のクライアント（WIF）で
              Claude に送り、呼び出しごとに記録する。Hermes には鍵を渡さない
  bridge.py   橋渡し。Hermes 用の別の Python の環境（evals/hermes/.venv）で動き、
              Hermes の AIAgent を使う
  speaker.py  ワーカーの評価の側から、Hermes を起こして発言させる
              （本番のエンジンの発言だけを替える）
  growth.py   会話を重ねて育つか・前のお相手のことが漏れないかを試す（記憶あり）

ほかの評価（evals/conversation）のテストは cases・run などを最上位の名前で読み込むため、
こちらは hermes.relay のようにパッケージの名前で読み込む（evals を sys.path に入れる）。
bridge.py だけは Hermes の環境で、ファイルとして動かす（このパッケージを読み込まない）。
"""
