import {useCallback, useEffect, useRef, useState} from 'react';
import {message, Modal} from 'antd';
import {desktopApi} from '../../platform/desktopApi';
import type {WechatArticleSummary} from '../../platform/types-article';
import {updateOutlineNodes} from './articleUtils';
import type {OutlineNode} from './types';

export type DraftSnapshot = {
    id: string;
    title: string;
    subtitle: string;
    content: string;
    outlineTree: OutlineNode[];
};

type Options = {
    /** 换了一份稿件：宿主需要清掉编辑器 HTML 缓存、批注菜单等 */
    onDraftApplied?: (draft: DraftSnapshot & {updatedAt: string | null}) => void;
};

const createArticleId = () => `article-${Date.now()}`;

function emptyDraft(id: string, summary?: WechatArticleSummary): DraftSnapshot {
    return {id, title: summary?.title ?? '', subtitle: summary?.subtitle ?? '', content: '', outlineTree: []};
}

/**
 * 多稿件生命周期：列表、切换、新建、删除、自动保存。
 * 正文本身也放在这里，切换稿件时整套字段一起换，避免串稿。
 */
export function useArticleDocuments({onDraftApplied}: Options = {}) {
    const [title, setTitle] = useState('');
    const [subtitle, setSubtitle] = useState('');
    const [content, setContent] = useState('');
    const [outlineTree, setOutlineTree] = useState<OutlineNode[]>([]);
    const [articles, setArticles] = useState<WechatArticleSummary[]>([]);
    const [activeArticleId, setActiveArticleId] = useState('');
    const [articlesLoading, setArticlesLoading] = useState(true);
    const [libraryOpen, setLibraryOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
    const [ready, setReady] = useState(false);
    const draftRef = useRef<DraftSnapshot>({id: '', title: '', subtitle: '', content: '', outlineTree: []});
    const appliedRef = useRef(onDraftApplied);
    appliedRef.current = onDraftApplied;

    const applyDraft = useCallback((draft: DraftSnapshot & {updatedAt?: string | null}) => {
        const snapshot: DraftSnapshot = {
            id: draft.id,
            title: draft.title,
            subtitle: draft.subtitle,
            content: draft.content,
            outlineTree: draft.outlineTree,
        };
        setActiveArticleId(snapshot.id);
        setTitle(snapshot.title);
        setSubtitle(snapshot.subtitle);
        setContent(snapshot.content);
        setOutlineTree(snapshot.outlineTree);
        setLastSavedAt(draft.updatedAt ?? null);
        // 同步刷新快照，避免切换瞬间的自动保存把内容写回上一份稿件
        draftRef.current = snapshot;
        appliedRef.current?.({...snapshot, updatedAt: draft.updatedAt ?? null});
    }, []);

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const list = await desktopApi.listWechatArticles();
                if (!active) return;
                setArticles(list);
                if (list.length) {
                    const draft = await desktopApi.loadWechatArticle(list[0].id);
                    if (!active) return;
                    if (draft) {
                        applyDraft({
                            id: draft.id,
                            title: draft.title,
                            subtitle: draft.subtitle,
                            content: draft.content,
                            outlineTree: draft.outlineTree as OutlineNode[],
                            updatedAt: draft.updatedAt,
                        });
                    } else {
                        applyDraft(emptyDraft(list[0].id, list[0]));
                    }
                } else {
                    const id = createArticleId();
                    setArticles([{id, title: '', subtitle: '', updatedAt: new Date().toISOString()}]);
                    setActiveArticleId(id);
                    draftRef.current = emptyDraft(id);
                }
            } catch {
                // 读取列表失败也允许继续写，保存时会再试一次
            } finally {
                if (active) {
                    setReady(true);
                    setArticlesLoading(false);
                }
            }
        })();
        return () => { active = false; };
    }, [applyDraft]);

    useEffect(() => {
        draftRef.current = {id: activeArticleId, title, subtitle, content, outlineTree};
    }, [activeArticleId, content, outlineTree, subtitle, title]);

    const saveDraft = useCallback(async (notify = false) => {
        const draft = draftRef.current;
        if (!draft.id) return;
        if (!draft.content.trim() && !draft.title.trim() && !draft.subtitle.trim() && !draft.outlineTree.length) return;
        setSaving(true);
        try {
            const savedAt = new Date().toISOString();
            await desktopApi.saveWechatArticle({...draft, updatedAt: savedAt});
            setLastSavedAt(savedAt);
            setArticles((previous) => previous.map((article) => (
                article.id === draft.id
                    ? {...article, title: draft.title, subtitle: draft.subtitle, updatedAt: savedAt}
                    : article
            )));
            if (notify) message.success('文章已保存');
        } catch (error) {
            if (notify) message.error(error instanceof Error ? error.message : '保存失败');
        } finally {
            setSaving(false);
        }
    }, []);

    // 每 10 秒把当前稿件落盘一次
    useEffect(() => {
        if (!ready) return;
        const timer = window.setInterval(() => { void saveDraft(); }, 10_000);
        return () => window.clearInterval(timer);
    }, [ready, saveDraft]);

    useEffect(() => {
        const handleSaveShortcut = (event: KeyboardEvent) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                event.preventDefault();
                void saveDraft(true);
            }
        };
        window.addEventListener('keydown', handleSaveShortcut);
        return () => window.removeEventListener('keydown', handleSaveShortcut);
    }, [saveDraft]);

    const switchArticle = useCallback(async (id: string) => {
        if (!id || id === draftRef.current.id) return;
        await saveDraft();
        const draft = await desktopApi.loadWechatArticle(id);
        if (draft) {
            applyDraft({
                id: draft.id,
                title: draft.title,
                subtitle: draft.subtitle,
                content: draft.content,
                outlineTree: draft.outlineTree as OutlineNode[],
                updatedAt: draft.updatedAt,
            });
            return;
        }
        applyDraft(emptyDraft(id, articles.find((article) => article.id === id)));
    }, [articles, applyDraft, saveDraft]);

    const createArticle = useCallback(async () => {
        await saveDraft();
        const id = createArticleId();
        setArticles((previous) => [{id, title: '', subtitle: '', updatedAt: new Date().toISOString()}, ...previous]);
        applyDraft(emptyDraft(id));
    }, [applyDraft, saveDraft]);

    const deleteArticle = useCallback((id: string) => {
        const target = articles.find((article) => article.id === id);
        const label = (target?.title ?? '').trim() || '未命名文章';
        Modal.confirm({
            title: `删除《${label}》？`,
            content: '删除后这份稿件会从列表里移除，且无法恢复。',
            okText: '删除',
            okType: 'danger',
            cancelText: '取消',
            onOk: async () => {
                try {
                    await desktopApi.deleteWechatArticle(id);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : '删除失败');
                    return;
                }
                const remaining = articles.filter((article) => article.id !== id);
                setArticles(remaining);
                if (id !== draftRef.current.id) return;
                if (remaining.length) {
                    const draft = await desktopApi.loadWechatArticle(remaining[0].id);
                    applyDraft(draft
                        ? {
                            id: draft.id,
                            title: draft.title,
                            subtitle: draft.subtitle,
                            content: draft.content,
                            outlineTree: draft.outlineTree as OutlineNode[],
                            updatedAt: draft.updatedAt,
                        }
                        : emptyDraft(remaining[0].id, remaining[0]));
                    return;
                }
                const nextId = createArticleId();
                setArticles([{id: nextId, title: '', subtitle: '', updatedAt: new Date().toISOString()}]);
                applyDraft(emptyDraft(nextId));
            },
        });
    }, [articles, applyDraft]);

    const addOutlineNode = (parentId: string | null, level: number) => {
        const node: OutlineNode = {id: `${Date.now()}-${Math.random()}`, level, text: '', children: []};
        if (!parentId) {
            setOutlineTree((previous) => [...previous, node]);
            return;
        }
        setOutlineTree((previous) => updateOutlineNodes(previous, parentId, (parent) => ({...parent, children: [...parent.children, node]})));
    };

    const updateOutlineText = (id: string, text: string) => {
        setOutlineTree((previous) => updateOutlineNodes(previous, id, (node) => ({...node, text})));
    };

    const removeOutlineNode = (id: string) => {
        setOutlineTree((previous) => updateOutlineNodes(previous, id, () => null));
    };

    return {
        title,
        setTitle,
        subtitle,
        setSubtitle,
        content,
        setContent,
        outlineTree,
        setOutlineTree,
        articles,
        activeArticleId,
        articlesLoading,
        libraryOpen,
        setLibraryOpen,
        saving,
        lastSavedAt,
        ready,
        saveDraft,
        switchArticle,
        createArticle,
        deleteArticle,
        addOutlineNode,
        updateOutlineText,
        removeOutlineNode,
    };
}
