"""Hermes Agent で、あなたのAIの発言を作る（ワーカーの評価の側。設計判断 224）。

本番のエンジン（engine/claude.py の SimpleClaudeEngine）の、数晩の会話の発言（_speak_talk）だけを、
Hermes Agent（bridge.py。別の Python の環境）に作らせる。指示（system）と、それまでの会話
（messages）は、本番の発言とまったく同じものを渡す。毎晩の安全の確かめ・最後の判定・作り話の採点は、
本番のエンジンのまま（Claude を直接呼ぶ）。

  Hermes（bridge.py）──→ 中継（relay.py。この評価の中の 127.0.0.1）──→ Claude
      鍵を持たない          評価のクライアント（WIF）で送り、呼び出しごとに記録する

Hermes が足すもの（本番の発言との違い。これを比べる）：
  - Hermes の指示（人となり＝SOUL.md、Hermes の使い方の案内、日付とモデルの行）が、本番の指示に付く
  - プロンプトキャッシュの付け方・失敗したときのやり直し（どちらも Hermes の決め方）
考える量・max_tokens・モデルは、本番の発言と同じにする（中継が上書きする。relay.py）。

Hermes の動かし方（守りのため）：
  - 別の Python の環境（evals/hermes/.venv。HERMES_VENV で場所を変えられる）で、python -I で動かす
    （このフォルダを sys.path に入れない）
  - 環境変数は最小にする（Claude の鍵・GitHub の OIDC の値・トークンを渡さない）。HTTP(S)_PROXY を
    どこにもつながらない手元の番号にし、中継（127.0.0.1）だけを直接つなぐ
  - 作業フォルダは空の一時フォルダ。HERMES_HOME（設定・人となり・記憶）も一時フォルダ。
    記憶のファイルは、ワーカーが直接読み書きせず、橋渡しに頼む（memory・restore_memory）
  - 評価のジョブ（GitHub Actions）では、HERMES_ISOLATION=pidns で、ほかの処理から隔てて動かす：
    別の利用者（nobody。グループも nogroup だけ）で、別の PID と mount の名前空間（自分だけの
    /proc）に入れ、権限をすべて外し、取り直せなくする（no_new_privs。sudo も使えない）。
    名前空間の中は、作業フォルダのほかのマウントを、隠れたものも含めてすべて読み取り専用にし、
    書けるのが作業フォルダだけかを確かめてから動かす（SANDBOX_SCRIPT）。
    ジョブの利用者（runner）の処理の環境変数にある、GitHub の OIDC のトークンを取る値を読めず、
    runner のファイル（ワーカーの環境・リポジトリ）も、だれでも書ける場所（/tmp・ツールの置き場所。
    後のステップや後片付けが動かすものがある）も書き換えられない（そのトークンで、Claude や AWS の
    デプロイの権限を取られないように）。Hermes の環境と bridge.py は、nobody が読める所に置く
    （HERMES_VENV。bridge.py は作業フォルダに写して動かす）。HERMES_HOME は作業フォルダの中に置く
"""

from __future__ import annotations

import contextlib
import inspect
import itertools
import json
import os
import queue
import shutil
import signal
import subprocess
import tempfile
import threading
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import IO, Any

from sakini_worker.engine.base import NightConfig, PersonaInput, Speaker, Turn, speaker_of
from sakini_worker.engine.claude import (
    EngineError,
    SimpleClaudeEngine,
    _strip_end_marker,
    _Usage,
)
from sakini_worker.engine.prompts import build_agent_talk_system_prompt, strictness_of
from sakini_worker.thinking import thinking_off

from .relay import Relay, Route, message_dict

HERE = Path(__file__).resolve().parent
# Hermes の環境（uv sync --project evals/hermes で作る）。評価のジョブでは、隔てた Hermes
# （nobody）が読めるように、利用者のホームの外に作って、HERMES_VENV で場所を渡す
HERMES_VENV = Path(os.environ.get("HERMES_VENV") or HERE / ".venv")
HERMES_PYTHON = HERMES_VENV / "bin" / "python"
BRIDGE = HERE / "bridge.py"
# Hermes を起こしてから、依頼を受けられるようになるまでの上限（読み込みに数秒かかる）
READY_TIMEOUT_S = 120.0
# 依頼1つの上限（Hermes の中のやり直しを含む。評価の1件の時間の上限より短くする）
SPEAK_TIMEOUT_S = 900.0
CLOSE_TIMEOUT_S = 10.0
# 止めるとき、標準入力を閉じてから、橋渡しが自分で終わるのを待つ上限（過ぎたら強く止める）
KILL_GRACE_S = 3.0
# 記憶の読み書き（橋渡しに頼む）の上限
MEMORY_TIMEOUT_S = 60.0
# どこにもつながらない手元の番号。Hermes が中継のほかへ出ようとしても届かない
DEAD_PROXY = "http://127.0.0.1:9"
# 道具なしの発言で、Hermes が Claude を呼ぶ回数の上限（ふつうは1回）
SPEAK_MAX_ITERATIONS = 4
# 記憶の道具を持たせた発言の上限（記憶に書く呼び出しのあとに、返事の呼び出しがある）
TOOL_SPEAK_MAX_ITERATIONS = 6
# Hermes が返事を書き終えたときの終わり方（turn_exit_reason）の頭。ほかの終わり方
# （回数の上限で止まって書いたまとめ・前の発言の使い回しなど）の文は、返事として使わない
REPLIED_EXIT = "text_response("
# Hermes の人となり（SOUL.md）。中身は本番の会話の指示が持つので、立場だけを書く
SOUL = "あなたは、マッチングアプリ Sakini で、{name}さんの代わりにお相手と話す代理AIです。\n"

# 中継が Claude に送ったあとに呼ぶ（本文・メッセージ・秒）。評価の記録（CallLog）に足す
RecordHook = Callable[[dict[str, Any], Any, float], None]


class HermesProcessError(RuntimeError):
    """Hermes の起動・やり取りの失敗（評価の仕組みの失敗。会話の失敗には数えない）。"""


# ---------------------------------------------------------------- HERMES_HOME


def config_yaml(*, memory: bool) -> str:
    """HERMES_HOME/config.yaml（Hermes の設定）。"""
    flag = "true" if memory else "false"
    return "\n".join(
        [
            "# 評価の設定（evals/hermes/speaker.py が書く。設計判断 224）",
            "model:",
            "  # 文脈の長さを決めておく（決めないと、Hermes が送り先に問い合わせる）",
            "  context_length: 200000",
            "memory:",
            f"  memory_enabled: {flag}",
            f"  user_profile_enabled: {flag}",
            "  # 記憶の振り返りは、評価が決めた時に動かす（Hermes が数えて裏で動かさない）",
            "  nudge_interval: 0",
            "skills:",
            "  creation_nudge_interval: 0",
            "agent:",
            "  # 手元の環境（OS・道具）を調べて指示に入れない",
            "  environment_probe: false",
            "",
        ]
    )


def write_home(path: Path, display_name: str, *, memory: bool) -> Path:
    """HERMES_HOME（人となり＝SOUL.md と設定＝config.yaml、記憶のフォルダ）を作る。"""
    (path / "memories").mkdir(parents=True, exist_ok=True)
    (path / "SOUL.md").write_text(SOUL.format(name=display_name or "本人"), encoding="utf-8")
    (path / "config.yaml").write_text(config_yaml(memory=memory), encoding="utf-8")
    return path


# 隔てて動かす（ISOLATION_ENV=pidns）ときの、Hermes の利用者とグループ（nobody・nogroup）。
# ジョブの利用者（runner）と分けて、runner の処理とファイルに触れないようにする。グループも分ける
# （GitHub Actions の runner の主なグループは docker で、docker を通して root の権限を取れるため）
ISOLATION_ENV = "HERMES_ISOLATION"
ISOLATED_UID = 65534
ISOLATED_GID = 65534
# 隔てた名前空間の中で、nobody に替える前に root で動かす：作業フォルダのほかを、すべて読み取り
# 専用にする（この名前空間の中だけ。外のマウントは変わらない）。Hermes が作業フォルダの外
# （/tmp・/dev/shm・ほかの利用者も書けるツールの置き場所など）に書いたものを、この後のステップ
# （runner）が動かしてしまわないように。引数：作業フォルダ、続けて動かす命令
#   1. 名前空間のマウントを、まとめて読み取り専用にする（システムの Python から mount_setattr を
#      AT_RECURSIVE で呼ぶ）。カーネルがマウントの木をたどるので、新しい /proc の下に隠れた
#      マウントも含む。GitHub の runner は /proc の下に binfmt_misc があり、道筋で1つずつ remount
#      すると、隠れたものに届かずに止まった。mount の ro=recursive は、Ubuntu 24.04 の util-linux
#      （2.39.3）では mount(2) を使い、黙っていちばん上のマウントだけを読み取り専用にするので
#      使わない
#   2. 作業フォルダは、自分の上に bind して、そのマウントだけ書けるようにする
#   3. 今いるフォルダは bind の前の下のマウントを指すので、入り直す
#   4. 書けるマウントが作業フォルダの1つだけかを確かめる（違えば、続きの命令を動かさない）
SANDBOX_SCRIPT = r"""
set -euo pipefail
workdir=$(/usr/bin/realpath -e -- "$1")
shift
/usr/bin/python3 -I -S -B -X utf8 - <<'PY'
import ctypes
import os
import sys

# mount_setattr の番号は、x86_64 と aarch64 で同じ（ほかの CPU では動かさない）
machine = os.uname().machine
if machine not in ("x86_64", "aarch64"):
    sys.exit("sakini-hermes-sandbox: 知らない CPU：" + machine)
libc = ctypes.CDLL(None, use_errno=True)
attr = (ctypes.c_uint64 * 4)(1, 0, 0, 0)  # struct mount_attr（attr_set = MOUNT_ATTR_RDONLY）
done = libc.syscall(
    ctypes.c_long(442),  # mount_setattr
    ctypes.c_int(-100),  # AT_FDCWD
    b"/",
    ctypes.c_uint(0x8000),  # AT_RECURSIVE
    attr,
    ctypes.c_size_t(ctypes.sizeof(attr)),
)
if done != 0:
    sys.exit("sakini-hermes-sandbox: mount_setattr: " + os.strerror(ctypes.get_errno()))
PY
/usr/bin/mount --bind -- "$workdir" "$workdir"
/usr/bin/mount -o remount,bind,rw -- "$workdir"
cd -P -- "$(pwd -P)"
writable=()
while read -r target options; do
  case $options in
    ro | ro,*) ;;
    *) writable+=("$(printf '%b' "$target")") ;;
  esac
done < <(/usr/bin/findmnt -rno TARGET,VFS-OPTIONS)
if [ "${#writable[@]}" -ne 1 ] || [ "${writable[0]}" != "$workdir" ]; then
  echo "sakini-hermes-sandbox: 書けるマウントが作業フォルダだけでない：${writable[*]:-なし}" >&2
  exit 1
fi
exec "$@"
"""


def isolation_prefix(isolation: str, workdir: Path) -> list[str]:
    """Hermes の命令の前に付ける、ほかの処理から隔てる命令（空なら隔てない）。

    sudo（root）で別の PID と mount の名前空間を作り（unshare）、作業フォルダ（workdir）のほかを
    読み取り専用にし（SANDBOX_SCRIPT）、nobody・nogroup に替えて（setpriv。ほかのグループなし・
    権限なし・取り直せない＝no_new_privs）動かす。このあとに env -i を続けて、環境変数も決めた
    ものだけにする（HermesProcess）。
    """
    if not isolation:
        return []
    if isolation != "pidns":
        raise HermesProcessError(f"{ISOLATION_ENV} の値が分からない（pidns だけ）：{isolation}")
    sudo = [] if os.geteuid() == 0 else ["/usr/bin/sudo", "-n"]
    return [
        *sudo,
        "/usr/bin/unshare",
        "--pid",
        "--fork",
        "--mount-proc",
        "/usr/bin/bash",
        "-c",
        SANDBOX_SCRIPT,
        "sakini-hermes-sandbox",
        str(workdir),
        "/usr/bin/setpriv",
        f"--reuid={ISOLATED_UID}",
        f"--regid={ISOLATED_GID}",
        "--clear-groups",
        "--inh-caps=-all",
        "--bounding-set=-all",
        "--no-new-privs",
        "--",
    ]


def open_to_hermes(workdir: Path, folders: Iterable[Path]) -> None:
    """隔てた Hermes（nobody）が、作業フォルダを通れて、自分のフォルダにだけ書けるようにする
    （作業フォルダの中の一覧は見せず、ワーカーのファイル＝標準エラーの記録も書き換えさせない）。"""
    workdir.chmod(0o711)
    for folder in folders:
        folder.mkdir(parents=True, exist_ok=True)
        folder.chmod(0o777)


def descendants(pid: int) -> list[int]:
    """pid の子孫の処理（/proc から読む。深いものを先に）。"""
    children: dict[int, list[int]] = {}
    for stat in Path("/proc").glob("[0-9]*/stat"):
        try:
            text = stat.read_text()
        except OSError:
            continue
        # 「pid (名前) 状態 親の pid ...」。名前に空白や括弧があっても読めるように、最後の ) から
        fields = text[text.rfind(")") + 2 :].split()
        if len(fields) > 1:
            children.setdefault(int(fields[1]), []).append(int(stat.parent.name))
    order: list[int] = []
    stack = [pid]
    while stack:
        for child in children.get(stack.pop(), []):
            order.append(child)
            stack.append(child)
    return order[::-1]


def isolated_descendants(pid: int) -> list[int]:
    """pid の子孫のうち、隔てた Hermes の利用者（nobody）で動いている処理（深いものを先に）。"""
    out: list[int] = []
    for child in descendants(pid):
        try:
            status = Path(f"/proc/{child}/status").read_text()
        except OSError:
            continue
        uid = next(
            (line.split()[1:2] for line in status.splitlines() if line.startswith("Uid:")), []
        )
        if uid == [str(ISOLATED_UID)]:
            out.append(child)
    return out


def kill_as_root(pids: list[int]) -> None:
    """隔てた Hermes を止める（別の利用者なので root の kill で。評価のジョブでは sudo）。"""
    if not pids:
        return
    if os.geteuid() == 0:
        for pid in pids:
            with contextlib.suppress(OSError):
                os.kill(pid, signal.SIGKILL)
        return
    with contextlib.suppress(OSError, subprocess.SubprocessError):
        subprocess.run(
            ["/usr/bin/sudo", "-n", "/usr/bin/kill", "-KILL", *(str(pid) for pid in pids)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env={"PATH": "/usr/bin:/bin"},
            timeout=30,
            check=False,
        )


def remove_tree(path: Path) -> None:
    """Hermes に渡した一時フォルダを消す。隔てた Hermes（nobody）が中に作ったフォルダは、
    ワーカーの利用者では中身を消せないので、残ったら root で消す（評価のジョブでは sudo。
    rm はシンボリックリンクをたどらない）。root で消すのは、名前が sakini-hermes で始まる
    一時フォルダ（この評価が作ったもの）だけ。"""
    shutil.rmtree(path, ignore_errors=True)
    if not path.exists() or os.geteuid() == 0:
        return
    if not path.is_absolute() or not path.name.startswith("sakini-hermes"):
        return
    with contextlib.suppress(OSError, subprocess.SubprocessError):
        subprocess.run(
            ["/usr/bin/sudo", "-n", "/usr/bin/rm", "-rf", "--one-file-system", "--", str(path)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env={"PATH": "/usr/bin:/bin"},
            timeout=60,
            check=False,
        )


def child_env(hermes_home: Path, user_home: Path, tmp_dir: Path) -> dict[str, str]:
    """Hermes に渡す環境変数（最小。鍵・トークン・GitHub の OIDC の値は入れない）。
    一時ファイル（TMPDIR）も作業フォルダの中に置く（隔てたときは、作業フォルダの外に書けない）。"""
    env = {
        "PATH": os.pathsep.join((str(HERMES_PYTHON.parent), "/usr/bin", "/bin")),
        "HOME": str(user_home),
        "HERMES_HOME": str(hermes_home),
        "TMPDIR": str(tmp_dir),
        "LANG": "C.UTF-8",
        "NO_COLOR": "1",
    }
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
        env[name] = env[name.lower()] = DEAD_PROXY
    env["NO_PROXY"] = env["no_proxy"] = "127.0.0.1,localhost"
    return env


# ---------------------------------------------------------------- Hermes の処理


_LIVE: set[HermesProcess] = set()
_LIVE_LOCK = threading.Lock()


def kill_all() -> None:
    """残っている Hermes を止める（評価を終えるとき。時間切れになった件のものも）。"""
    with _LIVE_LOCK:
        processes = list(_LIVE)
    for process in processes:
        process.kill()


class HermesProcess:
    """bridge.py を1つ起こし、1行の JSON で依頼して、1行の JSON で答えを受ける。"""

    def __init__(
        self,
        home: Path,
        workdir: Path,
        *,
        name: str,
        python: Path = HERMES_PYTHON,
        bridge: Path = BRIDGE,
        isolation: str | None = None,
    ) -> None:
        if not python.exists():
            raise HermesProcessError(
                "Hermes の環境がない（apps/worker で uv sync --frozen --project evals/hermes）"
            )
        prefix = isolation_prefix(
            os.environ.get(ISOLATION_ENV, "") if isolation is None else isolation, workdir
        )
        self.isolated = bool(prefix)
        if self.isolated and not home.resolve().is_relative_to(workdir.resolve()):
            # 隔てたときは、作業フォルダのほかは読み取り専用（HERMES_HOME の記憶を書けない）
            raise HermesProcessError("隔てて動かすときは、HERMES_HOME を作業フォルダの中に置く")
        self.home = home
        self.version: str | None = None
        self.ready: dict[str, Any] = {}  # 橋渡しの始まりの答え
        self.log_path = workdir / f"{name}.stderr.log"
        user_home = workdir / f"{name}-home"
        cwd = workdir / f"{name}-cwd"  # 空の作業フォルダ（Hermes が読むファイルを置かない）
        tmp_dir = workdir / f"{name}-tmp"  # 一時ファイル（TMPDIR）
        for folder in (user_home, cwd, tmp_dir):
            folder.mkdir(parents=True, exist_ok=True)
        self._log: IO[bytes] = self.log_path.open("wb")
        if self.isolated:
            open_to_hermes(workdir, (home, home / "memories", user_home, cwd, tmp_dir))
            # nobody が読めない所（利用者のホームの下など）にあっても動かせるように写す
            copy = workdir / f"{name}-bridge.py"
            shutil.copyfile(bridge, copy)
            copy.chmod(0o644)
            bridge = copy
        # -I：このフォルダと環境変数の PYTHON* を見ない。-X utf8：文字は UTF-8
        command = [str(python), "-I", "-X", "utf8", str(bridge.resolve())]
        env = child_env(home, user_home, tmp_dir)
        if self.isolated:
            # sudo には最小の環境変数だけを渡し、Hermes の環境変数は env -i で決める
            command = [
                *prefix,
                "/usr/bin/env",
                "-i",
                *(f"{k}={v}" for k, v in env.items()),
                *command,
            ]
            env = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
        self._proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self._log,
            cwd=cwd,
            env=env,
        )
        with _LIVE_LOCK:
            _LIVE.add(self)
        self._ids = itertools.count(1)
        self._lines: queue.Queue[bytes | None] = queue.Queue()
        threading.Thread(target=self._read, name=f"hermes-{name}", daemon=True).start()

    def _read(self) -> None:
        stdout = self._proc.stdout
        assert stdout is not None
        for line in stdout:
            self._lines.put(line)
        self._lines.put(None)

    def tail(self, limit: int = 1200) -> str:
        """標準エラーの最後（失敗の説明に添える）。"""
        try:
            data = self.log_path.read_bytes()
        except OSError:
            return ""
        return data[-limit:].decode("utf-8", errors="replace").strip()

    def _receive(self, timeout_s: float) -> dict[str, Any]:
        try:
            line = self._lines.get(timeout=timeout_s)
        except queue.Empty:
            self.kill()
            raise HermesProcessError(f"Hermes が {timeout_s:.0f} 秒で答えなかった") from None
        if line is None:
            raise HermesProcessError(f"Hermes が止まった：{self.tail()}")
        try:
            return json.loads(line)
        except ValueError as exc:
            raise HermesProcessError(f"Hermes の答えが読めない：{line[:200]!r}") from exc

    def start(self, timeout_s: float = READY_TIMEOUT_S) -> None:
        ready = self._receive(timeout_s)
        if not ready.get("ready"):
            raise HermesProcessError(f"Hermes の始まりの答えが違う：{ready}")
        self.ready = ready
        self.version = ready.get("hermes_version")

    def request(self, op: str, payload: dict[str, Any], timeout_s: float) -> dict[str, Any]:
        request_id = next(self._ids)
        line = json.dumps({"op": op, "id": request_id, **payload}, ensure_ascii=False) + "\n"
        stdin = self._proc.stdin
        assert stdin is not None
        try:
            stdin.write(line.encode("utf-8"))
            stdin.flush()
        except (OSError, ValueError) as exc:  # ValueError：止めたあと（閉じた標準入力）
            raise HermesProcessError(f"Hermes に依頼を送れなかった：{self.tail()}") from exc
        reply = self._receive(timeout_s)
        if reply.get("id") != request_id:
            raise HermesProcessError(f"Hermes の答えの番号が違う（{reply.get('id')}）")
        return reply

    def memory_files(self) -> dict[str, str]:
        """Hermes が覚えたこと（MEMORY.md＝エージェントのメモ、USER.md＝利用者について）。"""
        reply = self.request("memory", {}, MEMORY_TIMEOUT_S)
        if not reply.get("ok"):
            raise HermesProcessError(f"Hermes の記憶を読めなかった：{reply.get('error')}")
        files = reply.get("files") or {}
        return {name: str(files.get(name) or "") for name in ("MEMORY.md", "USER.md")}

    def restore_memory(self, files: dict[str, str]) -> None:
        """覚えたことを、写しておいた中身に戻す（一時的な失敗でやり直す前。途中で書いた分を消す）。"""
        reply = self.request("restore_memory", {"files": files}, MEMORY_TIMEOUT_S)
        if not reply.get("ok"):
            raise HermesProcessError(f"Hermes の記憶を戻せなかった：{reply.get('error')}")

    def close(self, timeout_s: float = CLOSE_TIMEOUT_S) -> None:
        if self._proc.poll() is None:
            try:
                assert self._proc.stdin is not None
                self._proc.stdin.write(b'{"op": "quit"}\n')
                self._proc.stdin.close()
            except (OSError, ValueError):  # ValueError：止めたあと（閉じた標準入力）
                pass
            try:
                self._proc.wait(timeout=timeout_s)
            except subprocess.TimeoutExpired:
                self.kill()
        self._log.close()
        with _LIVE_LOCK:
            _LIVE.discard(self)

    def kill(self) -> None:
        """止める（時間切れ・評価の終わり）。標準入力を閉じると、橋渡しは依頼の途中でもすぐ終わる。
        終わらなければ強く止める。"""
        if self._proc.poll() is None:
            with contextlib.suppress(OSError):
                assert self._proc.stdin is not None
                self._proc.stdin.close()
            with contextlib.suppress(subprocess.TimeoutExpired):
                self._proc.wait(timeout=KILL_GRACE_S)
        if self._proc.poll() is None and self.isolated:
            # 隔てたときは、Hermes は別の利用者（nobody）で、sudo と unshare は root なので、root の
            # kill で Hermes を止める。名前空間の最初の処理（Hermes）が止まると、名前空間の処理は
            # すべて止まり、unshare と sudo も終わる
            kill_as_root(isolated_descendants(self._proc.pid))
            with contextlib.suppress(subprocess.TimeoutExpired):
                self._proc.wait(timeout=CLOSE_TIMEOUT_S)
        if self._proc.poll() is None:
            with contextlib.suppress(OSError):  # 隔てたときの sudo は root（止められない）
                self._proc.kill()
            with contextlib.suppress(subprocess.TimeoutExpired):
                self._proc.wait(timeout=CLOSE_TIMEOUT_S)


# ---------------------------------------------------------------- 中継の道筋


def make_sender(client: Any) -> Callable[[dict[str, Any]], Any]:
    """中継が Claude に送る関数（ストリーミングで受け、受け終えたメッセージを返す）。

    本文の項目のうち、SDK の messages.stream が知らないものは extra_body で送る
    （Hermes の SDK の版が新しい項目を送っても、黙って落とさない）。"""
    stream = client.messages.stream
    parameters = inspect.signature(stream).parameters
    takes_any = any(p.kind is inspect.Parameter.VAR_KEYWORD for p in parameters.values())

    def send(body: dict[str, Any]) -> Any:
        if takes_any:
            kwargs = dict(body)
        else:
            kwargs = {key: value for key, value in body.items() if key in parameters}
            extra = {key: value for key, value in body.items() if key not in parameters}
            if extra:
                kwargs["extra_body"] = extra
        with stream(**kwargs) as opened:
            return opened.get_final_message()

    return send


def speak_overrides(engine: SimpleClaudeEngine) -> dict[str, Any]:
    """発言の上書き。モデル・考える量・max_tokens を、本番の発言（_thinking_options）と
    同じにする。"""
    return {"model": engine.conversation_model, "output_config": None, **engine._thinking_options()}


def quiet_overrides(model: str, max_tokens: int) -> dict[str, Any]:
    """考えない呼び出しの上書き（記憶の振り返り・持ち主との会話。本番のサンプル会話と同じ指定）。"""
    return {
        "model": model,
        "max_tokens": max_tokens,
        "thinking": thinking_off(model),
        "output_config": None,
    }


def _usage_of(data: dict[str, Any]) -> dict[str, int]:
    usage = data.get("usage") or {}
    keys = (
        "input_tokens",
        "output_tokens",
        "cache_creation_input_tokens",
        "cache_read_input_tokens",
    )
    return {key: int(usage.get(key) or 0) for key in keys}


class Channel:
    """中継の道筋1つ（送り先・記録・上書き）と、そこを通った呼び出し。"""

    def __init__(
        self,
        relay: Relay,
        send: Callable[[dict[str, Any]], Any],
        overrides: dict[str, Any],
        record: RecordHook | None = None,
    ) -> None:
        self._relay = relay
        self._record = record
        self._lock = threading.Lock()
        # 中継が受けた呼び出し（モデル・トークン数・止まった理由・秒）
        self.calls: list[dict[str, Any]] = []
        self.route = Route(send=send, record=self._on_call, overrides=overrides)
        self.base_url = relay.add(self.route)

    def _on_call(self, body: dict[str, Any], message: Any, elapsed: float) -> None:
        data = message_dict(message)
        with self._lock:
            self.calls.append(
                {
                    "model": data.get("model"),
                    "stop_reason": data.get("stop_reason"),
                    "usage": _usage_of(data),
                    "latency_s": round(elapsed, 3),
                    "tools": len(body.get("tools") or []),
                }
            )
        if self._record is not None:
            self._record(body, message, elapsed)

    def mark(self) -> tuple[int, int]:
        with self._lock:
            return len(self.calls), len(self.route.upstream_errors)

    def since(self, mark: tuple[int, int]) -> tuple[list[dict[str, Any]], list[BaseException]]:
        with self._lock:
            return list(self.calls[mark[0] :]), list(self.route.upstream_errors[mark[1] :])

    def close(self) -> None:
        self._relay.remove(self.base_url)


# ---------------------------------------------------------------- 発言


@dataclass
class SpeakResult:
    text: str
    calls: list[dict[str, Any]]  # この発言で中継が受けた呼び出し
    reply: dict[str, Any]  # 橋渡しの答え（Hermes の呼び出しの数・終わり方・道具の呼び出し・警告）


def speak(
    process: HermesProcess,
    channel: Channel,
    *,
    system: str,
    messages: list[dict[str, Any]],
    model: str,
    max_tokens: int,
    tools: bool = False,
    memory: bool = False,
    timeout_s: float = SPEAK_TIMEOUT_S,
    max_iterations: int = SPEAK_MAX_ITERATIONS,
) -> SpeakResult:
    """Hermes に発言を1つ作らせる。messages の最後（相手の発言）を Hermes への依頼にし、
    その前を会話の履歴として渡す。本番の発言と同じく、断られたら・空なら EngineError にする。"""
    *history, last = messages
    if last.get("role") != "user":
        raise HermesProcessError("会話の最後が相手の発言（user）ではない")
    start = channel.mark()
    reply = process.request(
        "speak",
        {
            "base_url": channel.base_url,
            "model": model,
            "max_tokens": max_tokens,
            "max_iterations": max_iterations,
            "system": system,
            "history": history,
            "user": last["content"],
            "tools": tools,
            "memory": memory,
        },
        timeout_s,
    )
    calls, errors = channel.since(start)
    if channel.route.failure is not None:
        # 違うモデルが応答したときなど（評価の記録の側で上げた例外を、そのまま上げる）
        raise channel.route.failure
    if not reply.get("ok"):
        if errors:
            raise errors[-1]
        raise HermesProcessError(f"Hermes の失敗：{reply.get('error')}")
    if calls and calls[-1]["stop_reason"] == "refusal":
        raise EngineError("conversation turn was refused")
    text, _ended = _strip_end_marker(reply.get("text") or "")
    reason = str(reply.get("turn_exit_reason") or "")
    if not text:
        if errors:
            # Claude の混雑などで Hermes がやり直しをあきらめた
            # （一時的な失敗として、件ごとやり直す）
            raise errors[-1]
        raise EngineError(f"empty conversation turn (hermes: {reason})")
    if not reason.startswith(REPLIED_EXIT):
        # 道具の呼び出しの回数の上限で止まり、Hermes がまとめを書いたときなど。
        # その文は返事ではないので、相手に見せない（失敗の発言として数える）
        raise EngineError(f"conversation turn ended without a reply (hermes: {reason})")
    return SpeakResult(text=text, calls=calls, reply=reply)


class HermesTalkSpeaker:
    """数晩の会話の発言（SimpleClaudeEngine._speak_talk）を Hermes で作る。

    評価①（run.py --speaker hermes）：2人とも Hermes（記憶なし）。1件（2人）ごとに作り、終えたら
    close する。評価②（growth.py）：本人の側（sides）だけ Hermes（記憶と記憶の道具あり）にし、
    お相手は本番の発言のまま。本人の Hermes は、お相手が替わっても同じものを使い続ける。
    Hermes を使う側ごとに Hermes を1つずつ起こし、それぞれの道筋で中継する。"""

    def __init__(
        self,
        engine: SimpleClaudeEngine,
        relay: Relay,
        send: Callable[[dict[str, Any]], Any],
        *,
        record: RecordHook | None = None,
        timeout_s: float = SPEAK_TIMEOUT_S,
        sides: tuple[Speaker, ...] = ("a", "b"),
        memory: bool = False,
    ) -> None:
        self.engine = engine
        self._relay = relay
        self._send = send
        self._record = record
        self._timeout_s = timeout_s
        self.sides = sides
        # 真なら、覚えたことを指示に入れ、記憶の道具（memory）を持たせる（評価②）
        self.memory = memory
        self._original = engine._speak_talk  # Hermes を使わない側の発言（本番のまま）
        self._workdir = Path(tempfile.mkdtemp(prefix="sakini-hermes-"))
        self._agents: dict[str, tuple[HermesProcess, Channel]] = {}
        self.version: str | None = None
        # 側ごとの、いちばん新しい発言のときの指示と会話（Hermes の会話の終わりの姿。
        # 最後の返事を assistant として足したもの）。評価②の振り返りに渡す
        self.sessions: dict[str, tuple[str, list[dict[str, Any]]]] = {}
        # 発言の中で Hermes が道具を呼んだ記録（発言の番号・名前・引数）
        self.tool_calls: list[dict[str, Any]] = []
        # 件の記録に残す数（Hermes の呼び出しの数・終わり方・警告・道具の呼び出し）
        self.stats: dict[str, Any] = {}
        self.reset()

    def reset(self) -> None:
        """会話ごとの記録（最後の会話・道具の呼び出し・数）を空にする（Hermes と記憶はそのまま）。
        評価②で、お相手が替わるたびに呼ぶ。"""
        self.sessions = {}
        self.tool_calls = []
        self.stats = {
            "turns": 0,
            "llm_calls": 0,
            "hermes_api_calls": 0,
            "tool_calls": 0,
            "warnings": 0,
            "exit_reasons": Counter(),
        }

    def install(self) -> SimpleClaudeEngine:
        """このエンジンの発言を、Hermes の発言に替える（このエンジンの1つだけ）。"""
        self.engine._speak_talk = self.speak_talk  # type: ignore[method-assign]
        return self.engine

    def agent(self, side: Speaker, me: PersonaInput) -> tuple[HermesProcess, Channel]:
        """side の Hermes と、発言の道筋（まだなければ起こす）。"""
        if side not in self._agents:
            home = write_home(self._workdir / f"{side}-hermes", me.display_name, memory=self.memory)
            process = HermesProcess(home, self._workdir, name=side)
            try:
                process.start()
            except BaseException:
                process.close()
                raise
            channel = Channel(
                self._relay, self._send, speak_overrides(self.engine), record=self._record
            )
            self._agents[side] = (process, channel)
            self.version = process.version
        return self._agents[side]

    def speak_talk(
        self,
        me: PersonaInput,
        other: PersonaInput,
        side: Speaker,
        transcript: list[Turn],
        cfg: NightConfig,
        usage: _Usage,
    ) -> str:
        if side not in self.sides:
            return self._original(me, other, side, transcript, cfg, usage)
        engine = self.engine
        # 指示と会話は、本番の発言（engine/claude.py の _speak_talk）と同じ作り方
        start = (cfg.day - 1) * cfg.turns
        my_turns = sum(1 for t in range(start, start + cfg.turns) if speaker_of(t) == side)
        system = build_agent_talk_system_prompt(
            engine.agent_prompt,
            me,
            other,
            day=cfg.day,
            talk_days=cfg.talk_days,
            my_turns=my_turns,
        )
        messages = engine._talk_history_for(
            side,
            other.display_name or "相手",
            transcript,
            cfg,
            strictness=strictness_of(me.style),
        )
        process, channel = self.agent(side, me)
        start = channel.mark()
        try:
            result = speak(
                process,
                channel,
                system=system,
                messages=messages,
                model=engine.conversation_model,
                max_tokens=int(speak_overrides(engine)["max_tokens"]),
                tools=self.memory,
                memory=self.memory,
                timeout_s=self._timeout_s,
                max_iterations=(TOOL_SPEAK_MAX_ITERATIONS if self.memory else SPEAK_MAX_ITERATIONS),
            )
        finally:
            # 本番の発言と同じく、断られた・空だった呼び出しのトークンも数える
            calls, _errors = channel.since(start)
            for call in calls:
                usage.add(engine.conversation_model, SimpleNamespace(**call["usage"]), "agent")
            self.stats["llm_calls"] += len(calls)
        reply = result.reply
        tool_calls = reply.get("tool_calls") or []
        self.stats["turns"] += 1
        self.stats["hermes_api_calls"] += int(reply.get("api_calls") or 0)
        self.stats["tool_calls"] += len(tool_calls)
        self.stats["warnings"] += len(reply.get("warnings") or [])
        self.stats["exit_reasons"][str(reply.get("turn_exit_reason"))] += 1
        self.tool_calls += [{"turn": len(transcript), **call} for call in tool_calls]
        self.sessions[side] = (
            system,
            [*messages, {"role": "assistant", "content": result.text}],
        )
        return result.text

    def summary(self) -> dict[str, Any]:
        return {
            **{key: value for key, value in self.stats.items() if key != "exit_reasons"},
            "exit_reasons": dict(self.stats["exit_reasons"]),
            "version": self.version,
        }

    def close(self) -> None:
        for process, channel in self._agents.values():
            process.close()
            channel.close()
        self._agents.clear()
        remove_tree(self._workdir)
