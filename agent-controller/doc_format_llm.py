"""论文排版「格式要求」解析工具（一次性进程）。

从 stdin 读一段 JSON 请求，调用本地引擎（local-llm-engine）的 LLM
完成一次非流式的结构化输出，再把结果以 JSON 写回 stdout。

请求：
    {"system": "...", "user": "...", "temperature": 0.1, "maxTokens": 4096}

响应：
    {"type": "doc_format_result", "content": "...", "model": "...", "elapsedMs": 1234}
    {"type": "doc_format_error", "error": "..."}
"""

import io
import os
import sys
import json
import time
import asyncio
import logging


def _ensure_utf8_stdio() -> None:
    """子进程管道默认可能是系统 locale（如 GBK），统一成 UTF-8 避免前端乱码。"""
    for name in ("stdin", "stdout", "stderr"):
        stream = getattr(sys, name)
        if not hasattr(stream, "buffer"):
            continue
        if getattr(stream, "encoding", "").lower() == "utf-8":
            continue
        setattr(
            sys,
            name,
            io.TextIOWrapper(
                stream.buffer,
                encoding="utf-8",
                errors="replace",
                line_buffering=True,
            ),
        )


_ensure_utf8_stdio()

if getattr(sys, "frozen", False):
    SCRIPT_DIR = sys._MEIPASS
    BASE_DIR = os.path.dirname(sys.executable)
else:
    _here = os.path.dirname(os.path.abspath(__file__))
    SCRIPT_DIR = _here
    BASE_DIR = os.path.abspath(os.path.join(_here, ".."))

LLM_ENGINE_DIR = os.path.join(BASE_DIR, "local-llm-engine")
RISK_JSON = os.path.join(SCRIPT_DIR, "llm_config", "risk.json")
os.environ.setdefault("YOLK_RISK_JSON", RISK_JSON)
if not getattr(sys, "frozen", False):
    sys.path.insert(0, LLM_ENGINE_DIR)

logging.basicConfig(
    level=logging.INFO,
    format="%(levelname)s [%(name)s] %(message)s",
    stream=sys.stderr,
    force=True,
)

try:
    import daytona_sdk

    sys.modules.setdefault("daytona", daytona_sdk)
except ImportError:
    pass

from app.llm import LLM  # noqa: E402
from app.schema import Message  # noqa: E402

DEFAULT_TIMEOUT_SECS = 150
MAX_TOKENS = 1536  # 输出 JSON 很短，给大一点留余量，避免模型漏输


def _emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


async def _run(request: dict) -> dict:
    system = str(request.get("system") or "").strip()
    user = str(request.get("user") or "").strip()
    if not user:
        raise ValueError("缺少待解析的格式要求内容")

    temperature = request.get("temperature")
    try:
        temperature = float(temperature) if temperature is not None else 0.1
    except (TypeError, ValueError):
        temperature = 0.1

    timeout_secs = request.get("timeoutSecs")
    try:
        timeout_secs = float(timeout_secs) if timeout_secs else DEFAULT_TIMEOUT_SECS
    except (TypeError, ValueError):
        timeout_secs = DEFAULT_TIMEOUT_SECS

    llm = LLM()
    # 排版解析只输出一小段 JSON，不需要上千 tokens；把生成长度压下来，显著加快返回。
    max_tokens = request.get("maxTokens")
    try:
        max_tokens = int(max_tokens) if max_tokens else MAX_TOKENS
    except (TypeError, ValueError):
        max_tokens = MAX_TOKENS
    try:
        llm.max_tokens = max(256, min(llm.max_tokens, max_tokens))
    except AttributeError:
        pass

    started = time.monotonic()
    system_msgs = [Message.system_message(system)] if system else []
    content = await asyncio.wait_for(
        llm.ask(
            [Message.user_message(user)],
            system_msgs=system_msgs,
            stream=False,
            temperature=temperature,
        ),
        timeout=timeout_secs,
    )
    elapsed_ms = int((time.monotonic() - started) * 1000)

    return {
        "type": "doc_format_result",
        "content": (content or "").strip(),
        "model": getattr(llm, "model", "") or "",
        "elapsedMs": elapsed_ms,
    }


def main() -> None:
    raw = sys.stdin.read().strip()
    if not raw:
        _emit({"type": "doc_format_error", "error": "没有收到请求内容"})
        sys.exit(0)
    try:
        request = json.loads(raw)
    except json.JSONDecodeError as e:
        _emit({"type": "doc_format_error", "error": f"请求 JSON 解析失败：{e}"})
        sys.exit(0)
    if not isinstance(request, dict):
        _emit({"type": "doc_format_error", "error": "请求格式不正确"})
        sys.exit(0)

    try:
        _emit(asyncio.run(_run(request)))
    except asyncio.TimeoutError:
        _emit({"type": "doc_format_error", "error": "模型响应超时，请缩短格式要求文档后重试"})
    except Exception as e:  # noqa: BLE001
        logging.exception("格式要求解析失败")
        _emit({"type": "doc_format_error", "error": f"本地模型调用失败：{e}"})
    finally:
        # one-shot 工具：结果已回给前端，强制退出，避免后台线程/任务挂住进程
        # 导致 Rust 侧等 stdout EOF 直到超时。
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        finally:
            os._exit(0)


if __name__ == "__main__":
    main()
