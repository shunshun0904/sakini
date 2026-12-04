"""AIとの会話の評価（設計判断 194）。

提案のお相手（話す人）が、持ち主の AI に話しかけたときの返事を測る。本番と同じ流れ
（sakini_worker.ai_chat.reply_to_turn）で質問を順に送り、返事と、話す人のメッセージの確かめを採点する。

会話の評価（evals/conversation）のテストは cases・run などを最上位の名前で読み込むため、
こちらは ai_chat.cases のようにパッケージの名前で読み込む（evals を sys.path に入れる）。
"""
