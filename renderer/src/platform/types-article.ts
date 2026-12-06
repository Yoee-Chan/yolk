export type WechatArticleDraft = {
  id: string;
  title: string;
  subtitle: string;
  content: string;
  outlineTree: unknown[];
  createdAt?: string;
  updatedAt: string;
};

/** 稿件列表项：左侧文档列表用它渲染，切换时按 id 再读取正文 */
export type WechatArticleSummary = {
  id: string;
  title: string;
  subtitle: string;
  updatedAt: string;
};

export type AnnotationRequest = {
  selectedText: string;
  annotation: string;
  articleTitle?: string;
  articleContent?: string;
  authToken?: string;
  apiUrl?: string;
};
