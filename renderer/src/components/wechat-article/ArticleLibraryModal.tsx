import {useMemo} from 'react';
import {Modal} from 'antd';
import {PlusOutlined} from '@ant-design/icons';
import type {WechatArticleSummary} from '../../platform/types-article';

type Props = {
    open: boolean;
    articles: WechatArticleSummary[];
    activeArticleId: string;
    /** 当前正在编辑的标题，未保存的新名字也要在列表里立刻可见 */
    activeTitle: string;
    onClose: () => void;
    onSelect: (id: string) => void;
    onDelete: (id: string) => void;
    onCreate: () => void;
};

/** 全部稿件弹窗里用完整时间，和侧边栏的「时:分」互补 */
export function formatArticleTimestamp(value: string) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const time = date.toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit'});
    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${time}`;
}

export default function ArticleLibraryModal({
    open,
    articles,
    activeArticleId,
    activeTitle,
    onClose,
    onSelect,
    onDelete,
    onCreate,
}: Props) {
    const rows = useMemo(() => articles.map((article) => {
        const isActive = article.id === activeArticleId;
        return {
            ...article,
            isActive,
            label: (isActive ? activeTitle : article.title).trim() || '未命名文章',
        };
    }), [articles, activeArticleId, activeTitle]);

    return (
        <Modal
            open={open}
            onCancel={onClose}
            title="我的文章"
            footer={null}
            width={560}
            centered
        >
            <div className="wechat-article-library">
                <p className="wechat-article-library__hint">共 {articles.length} 篇，点击任意一篇即可切换，内容会自动保存。</p>
                <ul className="wechat-article-library__list">
                    {rows.map((article) => (
                        <li key={article.id} className={article.isActive ? 'wechat-article-library__item is-active' : 'wechat-article-library__item'}>
                            <button
                                type="button"
                                className="wechat-article-library__open"
                                onClick={() => onSelect(article.id)}
                            >
                                <span className="wechat-article-library__dot"/>
                                <span className="wechat-article-library__name">{article.label}</span>
                                <span className="wechat-article-library__time">{formatArticleTimestamp(article.updatedAt)}</span>
                            </button>
                            {articles.length > 1 ? (
                                <button
                                    type="button"
                                    className="wechat-article-library__remove"
                                    aria-label={`删除《${article.label}》`}
                                    onClick={() => onDelete(article.id)}
                                >
                                    删除
                                </button>
                            ) : null}
                        </li>
                    ))}
                </ul>
                <div className="wechat-article-library__footer">
                    <button type="button" className="wechat-article-library__new" onClick={onCreate}>
                        <PlusOutlined/> 新建文章
                    </button>
                </div>
            </div>
        </Modal>
    );
}
