import {CopyOutlined, FileTextOutlined} from '@ant-design/icons';

type Props = {
    generating: boolean;
    hasContent: boolean;
    editing: boolean;
    lastSavedAt: string | null;
    onToggleEditing: () => void;
    onExportWord: () => void;
    onCopyAll: () => void;
};

/** 正文区顶部状态条：生成状态、最近保存时间与操作按钮 */
export default function ArticleActionBar({
    generating,
    hasContent,
    editing,
    lastSavedAt,
    onToggleEditing,
    onExportWord,
    onCopyAll,
}: Props) {
    const status = generating ? '正在为你撰写文章…' : hasContent ? '已保存到本地' : '新建文章';
    return (
        <div className="wechat-article__toolbar">
            <span>{status}</span>
            {lastSavedAt ? <small className="wechat-article__saved">最近保存 {new Date(lastSavedAt).toLocaleTimeString()}</small> : null}
            <div className="wechat-article__actions">
                <button type="button" onClick={onToggleEditing}>{editing ? '完成编辑' : '编辑文章'}</button>
                {hasContent ? <button type="button" onClick={onExportWord}><FileTextOutlined/> 导出 Word</button> : null}
                {hasContent ? <button type="button" onClick={onCopyAll}><CopyOutlined/> 复制全文</button> : null}
            </div>
        </div>
    );
}
