//! 「文档排版」：把前端整理好的格式规格交给 Word 统一切换排版。
//!
//! 真正的排版动作由 `src-tauri/resources/document-format/format-docx.ps1` 完成
//! （PowerShell + Word COM）。这里只负责：
//!   1. 弹选择框、把 docx 原始字节回传前端（前端用 jszip 解析样式，不依赖 Node）
//!   2. 把规格 JSON 落到临时文件，用 VBScript 启动器隐藏窗口调起 PowerShell
//!   3. 读回结果 JSON，翻译成前端能直接展示的中文错误

use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tokio::{fs, process::Command};

use crate::agent_paths::repo_root;
use crate::commands::base64_encode;
use crate::process_util::{hide_console_std, hide_console_tokio};

const TOOL_DIR_NAME: &str = "document-format";

/// 选择一份 Word 文档并回传路径 + 原始字节，前端据此解析文档里的字体字号。
#[tauri::command]
pub async fn pick_docx_path(app: AppHandle) -> Result<Option<Value>, String> {
    let handle = app.clone();
    let picked = tokio::task::spawn_blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        handle
            .dialog()
            .file()
            .add_filter("Word 文档", &["docx", "doc"])
            .blocking_pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let path = match picked {
        Some(p) => p.to_string(),
        None => return Ok(None),
    };
    let bytes = fs::read(&path)
        .await
        .map_err(|e| format!("读取 Word 文档失败：{e}"))?;
    let file_name = PathBuf::from(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "document.docx".into());
    Ok(Some(json!({
        "path": path,
        "fileName": file_name,
        "base64": base64_encode(&bytes),
    })))
}

/// 按规格执行排版。`request` 就是前端生成的规格 JSON（sourcePath/outputPath/page/sections/table/options）。
#[tauri::command]
pub async fn apply_document_format(app: AppHandle, request: Value) -> Result<Value, String> {
    let source = request
        .get("sourcePath")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let output = request
        .get("outputPath")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if source.is_empty() {
        return Err("请先选择需要排版的 Word 文档".into());
    }
    if output.is_empty() {
        return Err("请选择输出位置".into());
    }
    if !PathBuf::from(&source).exists() {
        return Err(format!("源文档不存在：{source}"));
    }
    if let Some(parent) = PathBuf::from(&output).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("创建输出目录失败：{e}"))?;
        }
    }

    let tool_dir = resolve_tool_dir(&app)
        .ok_or_else(|| "找不到排版脚本 format-docx.ps1，请重新安装应用".to_string())?;

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let work_dir = std::env::temp_dir().join("yolk-doc-format");
    fs::create_dir_all(&work_dir)
        .await
        .map_err(|e| format!("创建临时目录失败：{e}"))?;
    let spec_path = work_dir.join(format!("spec-{stamp}.json"));
    let result_path = work_dir.join(format!("result-{stamp}.json"));

    // 规格文件必须是 UTF-8（不带 BOM）：PowerShell 侧用 UTF8 显式读取。
    fs::write(&spec_path, serde_json::to_string_pretty(&request).map_err(|e| e.to_string())?)
        .await
        .map_err(|e| format!("写入排版规格失败：{e}"))?;
    let _ = fs::remove_file(&result_path).await;

    let run = run_tool(&tool_dir, &spec_path, &result_path).await;
    let result_text = fs::read_to_string(&result_path).await.unwrap_or_default();
    let _ = fs::remove_file(&spec_path).await;
    let _ = fs::remove_file(&result_path).await;

    if let Err(err) = run {
        // 脚本自己都没跑起来：直接把启动错误抛给前端
        if result_text.trim().is_empty() {
            return Err(err);
        }
    }

    let cleaned = result_text.trim().trim_start_matches('\u{feff}');
    if cleaned.is_empty() {
        return Err("排版脚本没有返回结果，请确认本机已安装 Microsoft Word".into());
    }
    let parsed: Value = serde_json::from_str(cleaned)
        .map_err(|e| format!("排版结果解析失败：{e}（原始输出：{}）", truncate(cleaned)))?;

    if parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
        let mut value = parsed;
        value["outputPath"] = json!(output);
        return Ok(value);
    }

    let code = parsed.get("code").and_then(|v| v.as_str()).unwrap_or("");
    let message = parsed.get("message").and_then(|v| v.as_str()).unwrap_or("");
    Err(translate_error(code, message))
}

/// 在资源管理器中定位输出文件，省去用户手动找路径。
#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err("文件不存在".into());
    }
    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer.exe");
        cmd.arg(format!("/select,{}", target.display()));
        hide_console_std(&mut cmd);
        cmd.spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let parent = target.parent().unwrap_or(std::path::Path::new("."));
        std::process::Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn translate_error(code: &str, message: &str) -> String {
    match code {
        "WORD_NOT_AVAILABLE" => {
            "未检测到 Microsoft Word：自动排版依赖 Word 的 COM 接口，请先安装 Word（WPS 暂不支持）".into()
        }
        "SOURCE_NOT_FOUND" | "SOURCE_REQUIRED" => "源文档不存在，请重新选择 Word 文档".into(),
        "OUTPUT_REQUIRED" => "请选择输出位置".into(),
        "SPEC_NOT_FOUND" => "排版规格文件读取失败，请重试".into(),
        "TOOL_MISSING" => "找不到排版脚本 format-docx.ps1，请重新安装应用".into(),
        "POWERSHELL_LAUNCH_FAILED" => "无法启动 PowerShell，请检查系统策略或安全软件".into(),
        _ => {
            if message.trim().is_empty() {
                "排版失败，请查看文档是否被 Word 占用后重试".into()
            } else {
                format!("排版失败：{message}")
            }
        }
    }
}

fn truncate(text: &str) -> String {
    let trimmed: String = text.chars().take(300).collect();
    trimmed
}

/// 排版脚本所在目录：开发期读仓库，打包后读资源目录。
fn resolve_tool_dir(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(root) = repo_root(Some(app)) {
        candidates.push(root.join("src-tauri").join("resources").join(TOOL_DIR_NAME));
        candidates.push(root.join("resources").join(TOOL_DIR_NAME));
    }
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("resources").join(TOOL_DIR_NAME));
        candidates.push(dir.join(TOOL_DIR_NAME));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("resources").join(TOOL_DIR_NAME));
            candidates.push(parent.join(TOOL_DIR_NAME));
        }
    }
    candidates
        .into_iter()
        .find(|dir| dir.join("format-docx.ps1").exists())
}

async fn run_tool(tool_dir: &PathBuf, spec: &PathBuf, result: &PathBuf) -> Result<(), String> {
    let ps1 = tool_dir.join("format-docx.ps1");
    let vbs = tool_dir.join("format-docx.vbs");

    // 首选直接调用 PowerShell：CREATE_NO_WINDOW 已能彻底隐藏控制台，链路最短。
    // -ExecutionPolicy Bypass 只作用于这一次调用，不修改系统策略。
    let mut cmd = Command::new("powershell.exe");
    cmd.arg("-NoProfile")
        .arg("-NonInteractive")
        .arg("-ExecutionPolicy")
        .arg("Bypass")
        .arg("-File")
        .arg(&ps1)
        .arg("-Spec")
        .arg(spec)
        .arg("-Result")
        .arg(result);
    hide_console_tokio(&mut cmd);
    let mut first_error = String::new();
    match cmd.output().await {
        Ok(output) => {
            if result.exists() {
                return Ok(());
            }
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                first_error = if stderr.is_empty() {
                    "排版脚本执行失败".into()
                } else {
                    format!("排版脚本执行失败：{stderr}")
                };
            }
        }
        Err(err) => first_error = format!("启动 PowerShell 失败：{err}"),
    }

    // 回退：用 VBScript 启动器再试一次（某些终端安全软件会拦截 PowerShell 直接启动脚本，
    // 但放行 WScript.Shell 的隐藏调用）。
    if vbs.exists() {
        let mut cmd = Command::new("wscript.exe");
        cmd.arg("//nologo").arg(&vbs).arg(spec).arg(result);
        hide_console_tokio(&mut cmd);
        if cmd.output().await.is_ok() && result.exists() {
            return Ok(());
        }
    }

    Err(if first_error.is_empty() {
        "排版脚本执行失败".into()
    } else {
        first_error
    })
}
