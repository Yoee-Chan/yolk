import {useMemo} from 'react';
import {PlusOutlined, ReloadOutlined, SendOutlined} from '@ant-design/icons';
import OutlineEditor from './OutlineEditor';
import type {OutlineNode} from './types';
import type {WechatArticleSummary} from '../../platform/types-article';

type ArticleSidebarProps = {
    title: string;
    subtitle: string;
    outlineTree: OutlineNode[];
    generating: boolean;
    hasContent: boolean;
    articles: WechatArticleSummary[];
    activeArticleId: string;
    articlesLoading: boolean;
    onTitleChange: (value: string) => void;
    onSubtitleChange: (value: string) => void;
    onOutlineChange: (id: string, text: string) => void;
    onOutlineAdd: (parentId: string | null, level: number) => void;
    onOutlineRemove: (id: string) => void;
    onGenerate: () => void;
    onSelectArticle: (id: string) => void;
    onNewArticle: () => void;
    onDeleteArticle: (id: string) => void;
    onOpenArticleLibrary: () => void;
};

/** 侧边栏只展示最近的几篇，更多的用弹窗看，避免稿件多了把侧栏撑爆 */
const RECENT_ARTICLE_LIMIT = 3;

/** 列表里只显示「时:分」，跨天再显示日期，避免侧边栏被时间戳撑长 */
function formatUpdatedAt(value: string) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    if (date.toDateString() === now.toDateString()) {
        return date.toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit'});
    }
    return `${date.getMonth() + 1}/${date.getDate()}`;
}

export default function ArticleSidebar({
    title,
    subtitle,
    outlineTree,
    generating,
    hasContent,
    articles,
    activeArticleId,
    articlesLoading,
    onTitleChange,
    onSubtitleChange,
    onOutlineChange,
    onOutlineAdd,
    onOutlineRemove,
    onGenerate,
    onSelectArticle,
    onNewArticle,
    onDeleteArticle,
    onOpenArticleLibrary,
}: ArticleSidebarProps) {
    const recentArticles = useMemo(() => {
        const head = articles.slice(0, RECENT_ARTICLE_LIMIT);
        if (!activeArticleId || head.some((article) => article.id === activeArticleId)) return head;
        // 正在写的那篇如果不在最近三篇里，也固定显示出来，避免「当前稿件消失」
        const active = articles.find((article) => article.id === activeArticleId);
        return active ? [active, ...head.slice(0, RECENT_ARTICLE_LIMIT - 1)] : head;
    }, [articles, activeArticleId]);
    return (
        <aside className="wechat-composer__form" aria-label="文章设置与目录">
            <div className="wechat-sidebar__brand">
                <span className="wechat-sidebar__logo">Y</span>
                <strong>Meta Yolk Docs</strong>
                <button type="button" aria-label="新建文章" onClick={onNewArticle}>＋</button>
            </div>
            <nav className="wechat-sidebar__nav" aria-label="工作区导航">
                <button type="button">⌂ <span>首页</span></button>
                <button type="button" className="is-active">☷ <span>目录</span></button>
            </nav>

            <div className="wechat-sidebar__articles">
                <div className="wechat-sidebar__articles-head">
                    <span>我的文章</span>
                    <span>{articles.length ? `${articles.length} 篇` : '暂无'}</span>
                </div>
                <ul className="wechat-sidebar__article-list">
                    {recentArticles.map((article) => {
                        const isActive = article.id === activeArticleId;
                        const label = (isActive ? title : article.title).trim() || '未命名文章';
                        return (
                            <li key={article.id} className={isActive ? 'wechat-sidebar__article-item is-active' : 'wechat-sidebar__article-item'}>
                                <button
                                    type="button"
                                    className="wechat-sidebar__article-open"
                                    onClick={() => onSelectArticle(article.id)}
                                    title={label}
                                    aria-current={isActive ? 'true' : undefined}
                                >
                                    <span className="wechat-sidebar__article-dot"/>
                                    <span className="wechat-sidebar__article-name">{label}</span>
                                    <span className="wechat-sidebar__article-time">{formatUpdatedAt(article.updatedAt)}</span>
                                </button>
                                {articles.length > 1 ? (
                                    <button
                                        type="button"
                                        className="wechat-sidebar__article-remove"
                                        aria-label={`删除《${label}》`}
                                        onClick={() => onDeleteArticle(article.id)}
                                    >
                                        ×
                                    </button>
                                ) : null}
                            </li>
                        );
                    })}
                    {!articles.length ? <li className="wechat-sidebar__article-empty">还没有稿件</li> : null}
                </ul>
                {articles.length > RECENT_ARTICLE_LIMIT ? (
                    <button type="button" className="wechat-sidebar__article-more" onClick={onOpenArticleLibrary}>
                        查看全部 {articles.length} 篇
                    </button>
                ) : null}
                <button type="button" className="wechat-sidebar__article-new" onClick={onNewArticle} disabled={articlesLoading}>
                    <PlusOutlined/> 新建文章
                </button>
            </div>

            <div className="wechat-sidebar__settings-title">文章设置</div>
            <label htmlFor="article-title">文章标题</label>
            <input
                id="article-title"
                value={title}
                onChange={(event) => onTitleChange(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && onGenerate()}
                placeholder="例如：真正拉开人与人差距的，是这 3 种能力"
                maxLength={80}
            />
            <div className="wechat-composer__hint">
                <span>输入一个清晰、有吸引力的标题</span>
                <span>{title.length}/80</span>
            </div>

            <label htmlFor="article-subtitle">文章副标题 <span>可选</span></label>
            <input
                id="article-subtitle"
                value={subtitle}
                onChange={(event) => onSubtitleChange(event.target.value)}
                placeholder="用一句话说明文章核心观点"
                maxLength={100}
            />

            <div className="wechat-composer__outline-heading">
                <span>文章脉络</span>
                <span>流程图目录</span>
            </div>
            <OutlineEditor
                nodes={outlineTree}
                onChange={onOutlineChange}
                onAdd={onOutlineAdd}
                onRemove={onOutlineRemove}
            />

            <button type="button" className="wechat-composer__generate" onClick={onGenerate}>
                {generating ? <ReloadOutlined spin/> : <SendOutlined/>}
                {generating ? '停止生成' : hasContent ? '重新生成' : 'AI 补全文章'}
            </button>
        </aside>
    );
}
