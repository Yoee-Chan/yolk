import type { DesktopApi } from './types';

function requireWindowApi(): Window['api'] {
  if (!window.api) throw new Error('Electron api unavailable');
  return window.api;
}

export const electronApi: DesktopApi = {
  runAgent: (args, onData, onError, onExit) => requireWindowApi().runPython(args, onData, onError, onExit),
  cancelAgent: () => requireWindowApi().cancelPython(),
  sendAgentInput: (data) => requireWindowApi().sendPythonInput(data),
  onAgentInputEcho: (cb) => requireWindowApi().onPythonInputEcho?.(cb),
  selectFolder: () => requireWindowApi().selectFolder(),
  importWechatDocx: () => requireWindowApi().importWechatDocx(),
  async listWechatArticles() {
    // Electron 旧版只存一份草稿，这里把它当成唯一一篇稿件
    const draft = await requireWindowApi().loadWechatArticle('');
    if (!draft) return [];
    return [{id: draft.id, title: draft.title, subtitle: draft.subtitle, updatedAt: draft.updatedAt}];
  },
  loadWechatArticle: (id) => requireWindowApi().loadWechatArticle(id),
  saveWechatArticle: (a) => requireWindowApi().saveWechatArticle(a),
  async deleteWechatArticle() {
    throw new Error('Electron 运行时不支持删除稿件');
  },
  annotateWechatArticle: (r) => requireWindowApi().annotateWechatArticle(r),
  llmSetting: (p) => requireWindowApi().llmSetting(p),
  jiraOAuthLogin: (o) => requireWindowApi().jiraOAuthLogin(o),
  saveDocxFile() {
    return Promise.reject(new Error('导出 Word 仅支持 Yolk 桌面版（Tauri）'));
  },
  async loadPipelineStore() {
    const api = requireWindowApi() as unknown as {
      loadPipelineStore?: () => Promise<unknown>;
    };
    if (!api.loadPipelineStore) throw new Error('当前运行时不支持流水线本地存储');
    return api.loadPipelineStore();
  },
  async savePipelineStore(store) {
    const api = requireWindowApi() as unknown as {
      savePipelineStore?: (value: unknown) => Promise<string>;
    };
    if (!api.savePipelineStore) throw new Error('当前运行时不支持流水线本地存储');
    return api.savePipelineStore(store);
  },
  pickDocxPath() {
    return Promise.reject(new Error('文档排版仅支持 Yolk 桌面版（Tauri）'));
  },
  applyDocumentFormat() {
    return Promise.reject(new Error('文档排版仅支持 Yolk 桌面版（Tauri）'));
  },
  revealInExplorer() {
    return Promise.reject(new Error('文档排版仅支持 Yolk 桌面版（Tauri）'));
  },
  docFormatLlm() {
    return Promise.reject(new Error('文档排版的 AI 解析仅支持 Yolk 桌面版（Tauri）'));
  },
};
