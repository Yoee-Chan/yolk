# Electron 到 Tauri 2 迁移计划

## 迁移目标

仅将 Electron 替换为 Tauri 2，并打包成 Windows 安装应用。

本次迁移保持以下内容不变：

- React 页面、组件、样式、路由和交互
- Python Agent、OpenManus、`agent-controller` 和 `local-llm-engine`
- Agent 输入输出协议
- 聊天、文章编辑、连接器、设置等业务功能
- 用户现有的操作方式和数据流程

本阶段不做：

- Python Agent 重写
- OpenManus 重写
- React 页面重构
- VR 功能开发
- Rust 业务功能重构
- Agent 协议优化

Rust 仅用于实现 Tauri 2 必需的桌面桥接能力。

## 当前 Electron 功能基线

主要迁移入口：

- `electron/main/index.ts`：窗口、Python 子进程、IPC、文件选择、文章读写、DOCX 导入、批注、LLM 设置和 Jira OAuth。
- `electron/preload/index.ts`：向 React 暴露 Electron API。
- `package.json`：Electron/Vite 构建和 Windows 安装包配置。
- `electron.vite.config.ts`：Electron/Vite 构建配置。
- `electron/docx/docxToMarkdown.ts`：DOCX 转 Markdown 逻辑。
- `electron/docx/packageService.ts`：DOCX 导入服务。
- `agent-controller/agent_stream.py`：Agent 流式入口。
- `agent-controller/agent_tools.py`：Agent 工具入口。

需要记录并在 Tauri 中对照验证的功能：

1. 应用启动和主窗口尺寸
2. React 页面和路由
3. Agent 启动
4. Agent 流式输出
5. Agent 中断
6. Agent 人工输入
7. LLM 设置
8. 工作区选择
9. 微信文章保存和读取
10. DOCX 导入
11. 文章批注改写
12. Jira OAuth
13. Windows 安装、卸载和重新启动

## 目标架构

```text
React Renderer
      │
      │ Tauri command / event
      ▼
Tauri 2 Desktop Bridge
      │
      ├── 窗口和安装包
      ├── 文件选择和文件读写
      ├── Python 进程管理
      ├── Agent stdin/stdout/stderr
      └── OAuth 承载
             │
             ▼
Python Agent / OpenManus
```

## 实施阶段

### 1. 建立 Electron 功能基线

- 记录现有 Electron 版本的完整功能行为。
- 建立 Electron/Tauri 对照验收清单。
- 不修改业务代码。

### 2. 创建 Tauri 2 工程骨架

新增 `src-tauri/`，配置：

- Tauri 2
- Windows 构建
- React 开发服务器
- React 生产构建目录
- 应用名称、ID、版本和图标
- 窗口尺寸和标题
- Tauri bundle 和 NSIS 安装器

将 React 前端接入普通 Vite/Tauri 构建流程。React 页面、样式、路由和业务组件不改动。

先生成最小 Tauri 安装包，确认窗口、React 页面和静态资源正常。

### 3. 替换 Electron preload/IPC 适配

增加桌面 API 适配层，例如：

```text
renderer/src/platform/
├── desktopApi.ts
├── electronApi.ts
└── tauriApi.ts
```

保持现有接口语义和数据结构，覆盖：

- `run-agent-controller`
- `cancel-agent-controller`
- `agent-controller-input`
- `import-wechat-docx`
- `load-wechat-article`
- `save-wechat-article`
- `annotate-wechat-article`
- `select-folder`
- `llm-Setting`
- `jira-oauth-login`

React 组件只进行必要的 API 调用替换，不改变界面和交互。迁移期间保留 Electron 实现作为回退和对照基线。

### 4. 迁移 Python Agent 进程管理

Tauri 侧继续启动：

开发环境：

```text
python agent-controller/agent_stream.py
python agent-controller/agent_tools.py
```

生产环境：

```text
agent_stream.exe
agent_tools.exe
```

保持以下行为：

- Agent 长驻进程
- 一次性工具进程
- stdin 写入
- stdout/stderr 读取
- 流式内容推送
- 错误推送
- 退出通知
- Agent 中断
- 异常重启
- UTF-8 中文编码

Tauri event 尽量保持现有事件语义：

```text
agent-controller-stream
agent-controller-error
agent-controller-exit
agent-controller-input-echo
```

需要验证普通对话、多轮历史、流式输出、取消、人工输入、异常退出和中文编码。

### 5. 迁移文件、配置和文章能力

迁移：

- 文件夹选择
- workspace 配置读取
- LLM 配置读取
- 文章 JSON 读取和保存
- 工作区目录创建
- DOCX 文件选择

明确区分：

```text
应用资源目录：agent_stream.exe、agent_tools.exe、静态资源
应用数据目录：用户配置、文章草稿、登录信息
用户工作区：用户指定的 workspace
```

不能依赖安装后的当前工作目录，确保安装到任意 Windows 路径后仍然正常运行。

### 6. 保留并接入 DOCX 导入

现有 DOCX 转换逻辑继续保留，不重写转换算法。

优先将现有 Node/TypeScript DOCX 转换逻辑作为独立 sidecar 或兼容运行入口接入 Tauri。

验证 Electron 和 Tauri 导入结果的一致性：

- 标题
- 正文
- Markdown
- 大纲
- 图片
- 中文内容
- 特殊格式
- 大文件

### 7. 迁移批注、LLM 设置和 Jira OAuth

保持以下内容不变：

- 批注 Prompt
- LLM 请求参数
- 配置来源
- 返回格式
- UI 行为
- 文章替换逻辑

Jira OAuth 继续复用 Python 侧的 `oauth_start` 和 `oauth_finish` 逻辑，Tauri 只替换 Electron 的窗口或浏览器回调承载方式。

验证授权成功、取消授权、重复授权、token 保存和错误恢复。

### 8. 配置 Windows 安装包

配置：

- Tauri bundle
- NSIS
- 应用图标
- 应用名称和版本
- 安装目录选择
- 桌面快捷方式
- 开始菜单快捷方式
- Python sidecar 资源
- DOCX 转换入口

最终安装包至少包含：

```text
Yolk.exe
agent_stream.exe
agent_tools.exe
docx_converter.exe（如采用独立转换器）
前端静态资源
必要的应用资源
```

在没有 Node、Python 和 Rust 环境的干净 Windows 机器上验证安装、启动、Agent、DOCX、配置、升级和卸载。

### 9. 回归验证并移除 Electron

完整对照验证：

| 功能 | 预期结果 |
|---|---|
| 应用启动 | 与 Electron 一致 |
| 主窗口 | 尺寸和标题一致 |
| 页面和路由 | 与 Electron 一致 |
| Agent 启动 | 与 Electron 一致 |
| 流式输出 | 与 Electron 一致 |
| Agent 取消 | 与 Electron 一致 |
| 人工输入 | 与 Electron 一致 |
| LLM 设置 | 与 Electron 一致 |
| 工作区选择 | 与 Electron 一致 |
| 文章保存读取 | 与 Electron 一致 |
| DOCX 导入 | 输出结果一致 |
| 批注改写 | 与 Electron 一致 |
| Jira OAuth | 流程可用 |
| 安装和卸载 | 正常 |

只有 Tauri 版本全部通过后，才删除 Electron 构建脚本、preload、main 进程和相关依赖。

## 代码变更范围

允许修改：

- `package.json`
- `electron.vite.config.ts` 或新的 Vite 配置
- `renderer/src/types/global.d.ts`
- `renderer/src/platform/*`
- `electron/preload/*`
- `electron/main/*`
- 新增 `src-tauri/*`
- 必要时新增 DOCX sidecar 构建脚本

原则上不修改：

- `renderer/src/components/*`
- `renderer/src/pages/*`
- `renderer/src/css/*`
- `agent-controller/*`
- `local-llm-engine/*`

Python 代码不修改。只有在 Tauri 生产路径要求调整启动入口时，才做最小的路径适配，不改变 Agent 逻辑。

## 推荐实施顺序

1. 建立 Electron 功能基线
2. 创建 Tauri 2 基础工程
3. 将 React 构建接入 Tauri
4. 抽象桌面 API
5. 迁移 Agent 进程管理
6. 迁移文件和配置能力
7. 接入 DOCX 转换
8. 迁移批注和 LLM 设置
9. 迁移 Jira OAuth
10. 配置 Windows 安装包
11. 完成 Electron/Tauri 对照测试
12. 删除 Electron

## 完成标准

- React 页面和用户操作流程无可感知变化。
- Python Agent 未重写，现有协议仍然可用。
- Agent 流式输出、取消、人工输入和异常退出行为与 Electron 一致。
- 文章保存、读取、DOCX 导入和批注结果兼容。
- Jira OAuth、LLM 设置和 workspace 配置继续可用。
- 干净 Windows 环境无需额外安装 Node 或 Python 即可运行。
- Electron 被移除，Tauri 2 成为唯一桌面容器。

