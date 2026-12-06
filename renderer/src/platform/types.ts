import type { WechatArticleDraft, WechatArticleSummary, AnnotationRequest } from './types-article';

export interface AgentRunRequest {
  msg: string;
  history?: unknown[];
  authToken?: string;
  apiUrl?: string;
  logSessionId?: string;
  taskId?: string;
  isFirstMessage?: boolean;
  interruptPrevious?: boolean;
  /** 流水线「立即执行」：用户点击即视为确认，跳过规划确认弹窗 */
  skipPlan?: boolean;
  pipelineId?: string;
}

export interface DocFormatLlmRequest {
  /** 系统提示词：角色 + 输出规则 */
  system: string;
  /** 用户提示词：要求文档原文 + 输出结构 */
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutSecs?: number;
  apiUrl?: string;
  authToken?: string;
  model?: string;
}

export interface DocFormatLlmResult {
  content: string;
  model: string;
  finishReason?: string;
  elapsedMs: number;
}

export interface DesktopApi {
  runAgent(args: AgentRunRequest | string, onData: (data: string) => void, onError: (err: string) => void, onExit: (code: number | null) => void): void;
  cancelAgent(): void;
  sendAgentInput(data: unknown): void;
  onAgentInputEcho?(callback: (data: string) => void): void | (() => void);
  selectFolder(): Promise<string | null>;
  importWechatDocx(): Promise<{ fileName: string; markdown: string; title: string; outline: Array<{ level: number; text: string }> } | null>;
  /** 公众号编排：列出所有已保存的稿件（点击即切换，像 Word 一样多文档） */
  listWechatArticles(): Promise<WechatArticleSummary[]>;
  loadWechatArticle(id: string): Promise<WechatArticleDraft | null>;
  saveWechatArticle(article: WechatArticleDraft): Promise<boolean>;
  deleteWechatArticle(id: string): Promise<boolean>;
  annotateWechatArticle(request: AnnotationRequest): Promise<{ replacement: string }>;
  llmSetting(param: string): Promise<string>;
  jiraOAuthLogin(options?: { default_project_key?: string }): Promise<unknown>;
  loadPipelineStore(): Promise<unknown>;
  savePipelineStore(store: unknown): Promise<string>;
  /** 博客/公众号：弹「另存为」对话框，把前端生成的 DOCX 字节写入选中的路径，取消返回 null */
  saveDocxFile?(fileName: string, base64: string): Promise<string | null>;
  /** 文档排版：选择 Word 文档并回传路径与原始字节（前端解析字体字号用） */
  pickDocxPath?(): Promise<{ path: string; fileName: string; base64: string } | null>;
  /** 文档排版：交给 PowerShell + Word COM 统一切换格式 */
  applyDocumentFormat?(request: unknown): Promise<unknown>;
  /** 文档排版：在资源管理器中定位输出文件 */
  revealInExplorer?(path: string): Promise<void>;
  /** 文档排版：把格式要求文档的文字交给模型解析成排版规格 */
  docFormatLlm?(request: DocFormatLlmRequest): Promise<DocFormatLlmResult>;
  /** 文档排版：把解析好的排版方案落盘，下次打开弹窗直接复用 */
  saveDocFormatProfile?(profile: unknown): Promise<void>;
  /** 文档排版：读取上次保存的排版方案，没有则返回 null */
  loadDocFormatProfile?(): Promise<unknown | null>;
}
