"""按邮件主题检索邮件，并把附件保存到本地目录。

优先走本机 Outlook 桌面版（PowerShell + COM，无需 pywin32）；
若本机没有经典 Outlook（只装了新版 Outlook / 家庭版 Office 时常见 COM 未注册），
则回退到 IMAP 直连邮箱，账号信息读 `agent-controller/llm_config/mail_account.json`。
"""

import asyncio
import email
import imaplib
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from email.header import decode_header
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.tool.base import BaseTool

_AC_ROOT = Path(__file__).resolve().parents[3] / "agent-controller"
_WORKSPACE_JSON = _AC_ROOT / "llm_config" / "workspace.json"
_MAIL_ACCOUNT_JSON = _AC_ROOT / "llm_config" / "mail_account.json"

if sys.platform == "win32":
    import winreg
else:  # pragma: no cover - 非 Windows 平台走不到这里
    winreg = None  # type: ignore[assignment]

_IMAP_REQUIRED_FIELDS = ("imap_host", "username", "password")


# --------------------------------------------------------------------------- #
# 本机 Outlook 环境探测（只读注册表 / 文件，不启动任何程序）
# --------------------------------------------------------------------------- #


def _reg_value(path: str, name: str = "", hive: Any = None) -> str:
    if winreg is None:
        return ""
    hive = winreg.HKEY_LOCAL_MACHINE if hive is None else hive
    try:
        with winreg.OpenKey(hive, path) as key:
            value, _ = winreg.QueryValueEx(key, name)
            return str(value).strip()
    except OSError:
        return ""


def _outlook_clsid(*, wow64: bool = False) -> str:
    """经典 Outlook 的 ProgID → CLSID 映射；为空说明 COM 自动化完全没注册。"""
    if winreg is None:
        return ""
    path = r"WOW6432Node\Outlook.Application\CLSID" if wow64 else r"Outlook.Application\CLSID"
    return _reg_value(path, "", winreg.HKEY_CLASSES_ROOT)


def _outlook_exe_paths() -> List[str]:
    """经典 Outlook 主程序路径；新版 Outlook（MSIX）没有这个 exe。"""
    found: List[str] = []
    install_path = _reg_value(
        r"SOFTWARE\Microsoft\Office\ClickToRun\Configuration", "InstallationPath"
    )
    if install_path:
        found += [
            os.path.join(install_path, "root", "Office16", "OUTLOOK.EXE"),
            os.path.join(install_path, "Office16", "OUTLOOK.EXE"),
        ]
    for root in (
        os.environ.get("ProgramFiles") or r"C:\Program Files",
        os.environ.get("ProgramFiles(x86)") or r"C:\Program Files (x86)",
    ):
        office = os.path.join(root, "Microsoft Office")
        for sub in (("root", "Office16"), ("Office16",), ("root", "Office15"), ("Office15",)):
            found.append(os.path.join(office, *sub, "OUTLOOK.EXE"))
    return [path for path in found if os.path.isfile(path)]


def _new_outlook_installed() -> bool:
    """新版 Outlook（Microsoft.OutlookForWindows）会在 LOCALAPPDATA 下建 Olk 目录。"""
    local = os.environ.get("LOCALAPPDATA")
    return bool(local) and os.path.isdir(os.path.join(local, "Microsoft", "Olk"))


def _office_products() -> Tuple[str, str]:
    ids = _reg_value(r"SOFTWARE\Microsoft\Office\ClickToRun\Configuration", "ProductReleaseIds")
    platform = _reg_value(r"SOFTWARE\Microsoft\Office\ClickToRun\Configuration", "Platform")
    return ids, platform


def _powershell_candidates() -> List[str]:
    """Outlook 与 PowerShell 位数必须一致，否则同样报 80040154。"""
    windir = os.environ.get("WINDIR") or r"C:\Windows"
    ps64 = os.path.join(windir, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    ps32 = os.path.join(windir, "SysWOW64", "WindowsPowerShell", "v1.0", "powershell.exe")
    ordered = [ps64, ps32]
    if _outlook_clsid(wow64=True) and not _outlook_clsid():
        ordered = [ps32, ps64]
    existing = [path for path in ordered if os.path.isfile(path)]
    return existing or ["powershell.exe"]


# --------------------------------------------------------------------------- #
# 脚本保持纯 ASCII，中文一律通过环境变量传入，避免 PowerShell 读文件时的编码坑。
# --------------------------------------------------------------------------- #
_PS_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$subject   = $env:YOLK_OL_SUBJECT
$saveDir   = $env:YOLK_OL_SAVE_DIR
$daysBack  = [int]$env:YOLK_OL_DAYS
$maxItems  = [int]$env:YOLK_OL_MAX_ITEMS
$includeSub = $env:YOLK_OL_SUBFOLDERS -eq '1'

if ([string]::IsNullOrWhiteSpace($subject)) { throw 'subject keyword is empty' }
if ([string]::IsNullOrWhiteSpace($saveDir)) { throw 'save dir is empty' }
New-Item -ItemType Directory -Force -Path $saveDir | Out-Null

$ol = New-Object -ComObject Outlook.Application
$ns = $ol.GetNamespace('MAPI')
$inbox = $ns.GetDefaultFolder(6)

$folders = @($inbox)
if ($includeSub) {
    foreach ($f in $inbox.Folders) { $folders += $f }
}

$since = (Get-Date).AddDays(-1 * $daysBack)
$matched = 0
$scanned = 0
$saved = New-Object System.Collections.ArrayList

foreach ($folder in $folders) {
    try { $items = $folder.Items } catch { continue }
    try { $items.Sort('[ReceivedTime]', $true) } catch { }
    foreach ($item in $items) {
        $scanned++
        if ($scanned -gt $maxItems) { break }
        try {
            if ($item.Class -ne 43) { continue }
            $rt = $item.ReceivedTime
        } catch { continue }
        if ($rt -lt $since) { break }
        $subj = [string]$item.Subject
        if ($subj -notlike "*$subject*") { continue }
        $matched++
        try { $atts = $item.Attachments } catch { continue }
        foreach ($att in $atts) {
            $target = Join-Path $saveDir ([string]$att.FileName)
            try {
                $att.SaveAsFile($target)
                [void]$saved.Add([pscustomobject]@{
                    fileName   = [string]$att.FileName
                    path       = $target
                    subject    = $subj
                    receivedAt = $rt.ToString('yyyy-MM-ddTHH:mm:ss')
                    source     = 'outlook'
                })
            } catch { }
        }
    }
}

[pscustomobject]@{
    matchedMails = $matched
    scannedItems = $scanned
    saveDir      = $saveDir
    saved        = @($saved)
} | ConvertTo-Json -Depth 6 -Compress
"""


def _read_json(path: Path) -> Dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _default_save_dir() -> str:
    """优先用工作区里名字含 merge excel 的子目录，其次工作区根，最后回退用户文档。"""
    data = _read_json(_WORKSPACE_JSON)
    root = str(data.get("workSpace") or "").strip()
    for item in data.get("subPath") or []:
        name = str(item.get("subPathName") or "")
        if "merge excel" in name.lower():
            return name
    if root:
        return root
    return str(Path.home() / "Documents" / "workspace")


def _decode_mime_header(raw: Optional[str]) -> str:
    if not raw:
        return ""
    parts = []
    for chunk, charset in decode_header(raw):
        if isinstance(chunk, bytes):
            try:
                parts.append(chunk.decode(charset or "utf-8", errors="replace"))
            except (LookupError, TypeError):
                parts.append(chunk.decode("utf-8", errors="replace"))
        else:
            parts.append(chunk)
    return "".join(parts).strip()


def _safe_filename(name: str, fallback: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]', "_", (name or "").strip())
    return cleaned or fallback


# --------------------------------------------------------------------------- #
# 后端一：本机 Outlook 桌面版（COM）
# --------------------------------------------------------------------------- #


def _one_line(text: str, limit: int = 400) -> str:
    """PowerShell 的报错是多行 + 缩进，压成一行再展示。"""
    return " ".join((text or "").split())[:limit]


def _run_powershell(env_extra: Dict[str, str], timeout: int) -> Tuple[Optional[subprocess.CompletedProcess], str]:
    """依次用 64 位 / 32 位 PowerShell 试一遍，返回第一个成功的结果。

    32 位 Office 只在 32 位 PowerShell 里可见其 COM 注册，这是 80040154 最常见的成因之一。
    """
    script_file = Path(tempfile.gettempdir()) / "yolk_outlook_attachment.ps1"
    script_file.write_text(_PS_SCRIPT, encoding="utf-8")
    env = {**os.environ, **env_extra, "PYTHONIOENCODING": "utf-8"}

    last_error = ""
    for exe in _powershell_candidates():
        try:
            proc = subprocess.run(
                [
                    exe,
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(script_file),
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                timeout=timeout,
            )
        except FileNotFoundError:
            last_error = f"找不到 PowerShell：{exe}"
            continue
        if proc.returncode == 0 and (proc.stdout or "").strip():
            return proc, ""
        last_error = _one_line(
            (proc.stderr or "").strip()
            or (proc.stdout or "").strip()
            or f"{os.path.basename(exe)} 退出码 {proc.returncode}"
        )
    return None, last_error


# --------------------------------------------------------------------------- #
# 后端二：IMAP 直连邮箱
# --------------------------------------------------------------------------- #


def _imap_config() -> Tuple[Optional[Dict[str, Any]], List[str]]:
    cfg = _read_json(_MAIL_ACCOUNT_JSON)
    missing = [key for key in _IMAP_REQUIRED_FIELDS if not str(cfg.get(key) or "").strip()]
    if missing:
        return None, missing
    return cfg, []


def _imap_setup_hint(missing: List[str]) -> str:
    if not missing:
        return ""
    return (
        f"IMAP 账号未配置完整：{_MAIL_ACCOUNT_JSON} 里的 {'、'.join(missing)} 为空。"
        "QQ 邮箱用 imap.qq.com、163 用 imap.163.com、Outlook.com/M365 用 outlook.office365.com"
        "（端口 993 + SSL）；password 填网页端生成的「应用专用密码 / 授权码」，不是登录密码。"
    )


def _imap_save_attachments(
    cfg: Dict[str, Any],
    keyword: str,
    save_dir: str,
    days_back: int,
    max_items: int,
) -> Dict[str, Any]:
    host = str(cfg["imap_host"]).strip()
    port = int(cfg.get("imap_port") or 993)
    use_ssl = bool(cfg.get("use_ssl", True))
    mailbox = str(cfg.get("mailbox") or "INBOX").strip()
    username = str(cfg["username"]).strip()
    password = str(cfg["password"])
    sender_filter = str(cfg.get("sender_contains") or "").strip().lower()

    os.makedirs(save_dir, exist_ok=True)
    client: imaplib.IMAP4 = (
        imaplib.IMAP4_SSL(host, port) if use_ssl else imaplib.IMAP4(host, port)
    )
    saved: List[Dict[str, Any]] = []
    matched = 0
    scanned = 0
    try:
        client.login(username, password)
        client.select(mailbox, readonly=True)
        since = (date.today() - timedelta(days=max(1, days_back))).strftime("%d-%b-%Y")
        status, data = client.search(None, f'(SINCE {since})')
        if status != "OK":
            raise RuntimeError(f"IMAP 检索失败：{status}")
        ids = (data[0] or b"").split()
        # 只看最近的邮件，避免大邮箱全量拉取
        ids = ids[-max(1, max_items) :]
        for msg_id in reversed(ids):
            scanned += 1
            status, header_data = client.fetch(
                msg_id, "(BODY.PEEK[HEADER.FIELDS (SUBJECT FROM)])"
            )
            if status != "OK" or not header_data:
                continue
            header_bytes = b""
            for chunk in header_data:
                if isinstance(chunk, tuple):
                    header_bytes += chunk[1]
            header_msg = email.message_from_bytes(header_bytes)
            subject = _decode_mime_header(header_msg.get("Subject"))
            sender = _decode_mime_header(header_msg.get("From")).lower()
            if keyword not in subject:
                continue
            if sender_filter and sender_filter not in sender:
                continue
            matched += 1
            status, full_data = client.fetch(msg_id, "(BODY.PEEK[])")
            if status != "OK" or not full_data:
                continue
            raw = b""
            for chunk in full_data:
                if isinstance(chunk, tuple):
                    raw += chunk[1]
            message = email.message_from_bytes(raw)
            for index, part in enumerate(message.walk()):
                if part.get_content_maintype() == "multipart":
                    continue
                disposition = (part.get("Content-Disposition") or "").lower()
                filename = _decode_mime_header(part.get_filename())
                if not filename:
                    if "attachment" not in disposition:
                        continue
                    filename = f"attachment-{index}"
                payload = part.get_payload(decode=True)
                if payload is None:
                    continue
                target = Path(save_dir) / _safe_filename(filename, f"attachment-{index}")
                target.write_bytes(payload)
                saved.append(
                    {
                        "fileName": target.name,
                        "path": str(target),
                        "subject": subject,
                        "receivedAt": "",
                        "source": "imap",
                    }
                )
    finally:
        try:
            client.logout()
        except Exception:
            pass

    return {"matchedMails": matched, "scannedItems": scanned, "saveDir": save_dir, "saved": saved}


# --------------------------------------------------------------------------- #
# 失败时的环境诊断信息
# --------------------------------------------------------------------------- #


def _build_failure_message(
    outlook_detail: str,
    imap_missing: List[str],
    imap_error: str,
) -> str:
    clsid64 = _outlook_clsid()
    clsid32 = _outlook_clsid(wow64=True)
    exe_paths = _outlook_exe_paths()
    products, platform = _office_products()
    new_outlook = _new_outlook_installed()
    classic_available = bool(clsid64 or clsid32 or exe_paths)

    lines: List[str] = ["无法读取邮箱附件：Classic Outlook（COM）与 IMAP 两条取件路径都不可用。"]

    facts: List[str] = []
    if clsid64 or clsid32:
        facts.append(
            f"已注册 {'64 位' if clsid64 else '32 位'} 的 Outlook.Application COM（CLSID {clsid64 or clsid32}）"
        )
    if exe_paths:
        facts.append(f"找到经典 Outlook 程序：{exe_paths[0]}")
    if products:
        facts.append(f"Office 产品：{products}" + (f"（{platform}）" if platform else ""))
    if new_outlook:
        facts.append("检测到「新版 Outlook for Windows」：Web 应用，不提供 COM 自动化接口，装它无法被工具调用")
    if not classic_available:
        facts.append("未找到 Classic Outlook 的 COM 注册，也没有 OUTLOOK.EXE")
    lines.append("【本机检测】")
    lines.extend(f"- {fact}" for fact in facts)

    lines.append("【怎么修（任选其一）】")
    if not classic_available:
        lines.append(
            "- 装含 Classic Outlook 的 Office（如 Microsoft 365 个人版/家庭版、Office 家庭和商业版），"
            "首次启动并登录邮箱后即可被自动化调用；注意「Office 家庭版 2024 / 新版 Outlook」都不含可自动化的 Outlook。"
        )
    else:
        lines.append(
            "- 已找到 Classic Outlook：请先打开并登录一次，并确认 Office 位数与 PowerShell 一致"
            "（32 位 Office 需要 32 位 PowerShell），或点「修复」修复 Office 安装。"
        )
    if imap_missing:
        lines.append(f"- 或者填 IMAP 账号：{_imap_setup_hint(imap_missing)}")
    else:
        lines.append("- 或者修好已填写的 IMAP 账号（连接/登录失败，原因见下）。")
    lines.append("- 这是本机环境/配置问题，重复执行不会成功；按上面步骤处理后重新执行即可。")

    if imap_error:
        lines.append(f"【IMAP 失败原因】{imap_error}")
    if outlook_detail:
        lines.append(f"【Outlook 原始报错】{outlook_detail}")
    return "\n".join(lines)


# --------------------------------------------------------------------------- #
# 工具
# --------------------------------------------------------------------------- #


class SaveOutlookAttachment(BaseTool):
    """按邮件主题检索邮件，并把匹配邮件的附件保存到本地目录。"""

    name: str = "save_outlook_attachment"
    description: str = (
        "在 Windows 上按「邮件主题关键词」检索邮箱，把匹配邮件的附件保存到本地目录，返回已保存文件的完整路径。"
        "取件方式有两种：配好 IMAP 账号时优先直连 IMAP；否则调用 Classic Outlook 桌面版（COM 自动化）。"
        "注意「新版 Outlook for Windows」是 Web 应用，没有 COM 自动化接口，无法被本工具调用；"
        "若两种方式都不可用，工具会返回本机环境检测结果与具体修复步骤（此时重试无效，必须改配置或装软件）。"
        "适用于「把某份报表邮件的附件下载下来」这类需求。只读取邮件，不会发送、删除或改动已读状态。"
    )
    parameters: dict = {
        "type": "object",
        "properties": {
            "subject_keyword": {
                "type": "string",
                "description": "邮件主题关键词，支持部分匹配。例：HSBC的交易报表",
            },
            "save_dir": {
                "type": "string",
                "description": "附件保存目录的绝对路径；不填则用工作区中的 merge excel 目录。",
            },
            "days_back": {
                "type": "integer",
                "description": "只检索最近多少天收到的邮件，默认 7。",
            },
            "include_subfolders": {
                "type": "boolean",
                "description": "是否同时检索收件箱的一级子文件夹（仅 Outlook 后端生效），默认 false。",
            },
            "max_items": {
                "type": "integer",
                "description": "最多扫描多少封邮件，默认 500，避免超大邮箱卡住。",
            },
        },
        "required": ["subject_keyword"],
    }

    async def execute(
        self,
        subject_keyword: str = "",
        save_dir: Optional[str] = None,
        days_back: int = 7,
        include_subfolders: bool = False,
        max_items: int = 500,
    ) -> str:
        if sys.platform != "win32":
            return "save_outlook_attachment 仅支持 Windows，当前系统未执行任何操作。"

        keyword = (subject_keyword or "").strip()
        if not keyword:
            return "缺少邮件主题关键词（subject_keyword），未执行任何操作。"

        days = max(1, int(days_back or 7))
        limit = max(1, int(max_items or 500))
        target_dir = (save_dir or "").strip() or _default_save_dir()

        imap_cfg, imap_missing = _imap_config()
        imap_error = ""

        # IMAP 账号配好就优先走 IMAP：新版 Outlook 没有 COM 接口，IMAP 更快也更稳。
        if imap_cfg:
            try:
                payload = await asyncio.to_thread(
                    _imap_save_attachments, imap_cfg, keyword, target_dir, days, limit
                )
                return self._format_result(payload, keyword, target_dir, days)
            except imaplib.IMAP4.error as e:
                imap_error = (
                    f"IMAP 登录或检索失败：{e}"
                    "（多数邮箱需在网页端开启 IMAP 并用「应用专用密码 / 授权码」，不是登录密码）"
                )
            except OSError as e:
                imap_error = f"连接 IMAP 服务器失败：{e}"

        outlook_detail = ""
        try:
            proc, error_text = await asyncio.to_thread(
                _run_powershell,
                {
                    "YOLK_OL_SUBJECT": keyword,
                    "YOLK_OL_SAVE_DIR": target_dir,
                    "YOLK_OL_DAYS": str(days),
                    "YOLK_OL_MAX_ITEMS": str(limit),
                    "YOLK_OL_SUBFOLDERS": "1" if include_subfolders else "0",
                },
                120,
            )
            outlook_detail = error_text
            if proc is not None:
                return self._format_result(
                    json.loads((proc.stdout or "").strip()), keyword, target_dir, days
                )
        except subprocess.TimeoutExpired:
            return "检索 Outlook 超时（120 秒），可能邮箱过大或 Outlook 正在同步，请稍后重试。"
        except json.JSONDecodeError:
            return "Outlook 返回内容无法解析，请稍后重试。"
        except OSError as e:
            outlook_detail = f"无法调用 PowerShell：{e}"

        return _build_failure_message(outlook_detail, imap_missing, imap_error)

    @staticmethod
    def _format_result(
        payload: Dict[str, Any], keyword: str, target_dir: str, days: int
    ) -> str:
        saved = payload.get("saved") or []
        if isinstance(saved, dict):
            saved = [saved]
        files = [item for item in saved if isinstance(item, dict)]
        matched = int(payload.get("matchedMails") or 0)
        if not files:
            return (
                f"未在最近 {days} 天找到主题包含「{keyword}」且带附件的邮件"
                f"（匹配邮件 {matched} 封，已扫描 {payload.get('scannedItems')} 项）。"
                f"保存目录：{target_dir}"
            )
        lines = [
            f"已匹配 {matched} 封主题包含「{keyword}」的邮件，"
            f"共保存 {len(files)} 个附件到 {target_dir}："
        ]
        for item in files:
            lines.append(f"- {item.get('path')}")
        return "\n".join(lines)
