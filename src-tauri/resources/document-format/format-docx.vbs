Option Explicit
' ------------------------------------------------------------------
'  format-docx.vbs
'  Word 排版工具启动器：用 VBScript 以「隐藏窗口 + 绕过执行策略」的方式
'  调起 format-docx.ps1，再把 PowerShell 的退出码原样返回给调用方。
'
'  用法：
'      wscript //nologo //B format-docx.vbs <spec.json> <result.json>
'
'  存在意义：
'      1. 打包后的 Tauri 主进程没有控制台，PowerShell 直接起进程仍可能闪窗；
'         WScript.Shell.Run 的 windowStyle=0 可以彻底隐藏。
'      2. 用户机器上执行策略可能是 Restricted，-ExecutionPolicy Bypass 是
'         唯一不改系统配置就能运行脚本的方式。
' ------------------------------------------------------------------
Dim fso, shell, scriptDir, ps1Path, specPath, resultPath, commandLine, exitCode

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

If WScript.Arguments.Count < 2 Then
    WScript.Echo "usage: wscript format-docx.vbs <spec.json> <result.json>"
    WScript.Quit 2
End If

specPath = WScript.Arguments(0)
resultPath = WScript.Arguments(1)
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
ps1Path = fso.BuildPath(scriptDir, "format-docx.ps1")

If Not fso.FileExists(ps1Path) Then
    WriteResult resultPath, "TOOL_MISSING"
    WScript.Quit 3
End If

commandLine = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass" _
    & " -WindowStyle Hidden -File """ & ps1Path & """" _
    & " -Spec """ & specPath & """" _
    & " -Result """ & resultPath & """"

On Error Resume Next
exitCode = shell.Run(commandLine, 0, True)
If Err.Number <> 0 Then
    WriteResult resultPath, "POWERSHELL_LAUNCH_FAILED"
    WScript.Quit 4
End If
On Error GoTo 0

WScript.Quit exitCode

Sub WriteResult(path, code)
    Dim stream, text
    text = "{""ok"":false,""code"":""" & code & """}"
    On Error Resume Next
    Set stream = fso.CreateTextFile(path, True)
    If Err.Number = 0 Then
        stream.Write text
        stream.Close
    End If
    On Error GoTo 0
End Sub
