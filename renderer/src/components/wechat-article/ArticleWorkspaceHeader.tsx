import {ArrowLeftOutlined, CheckOutlined, FileTextOutlined, UploadOutlined} from '@ant-design/icons';

type Props = {
    onBack: () => void;
    onNew: () => void;
    onImport: () => void;
    onSave: () => void;
    importing: boolean;
    saving: boolean;
};

export default function ArticleWorkspaceHeader({onBack, onNew, onImport, onSave, importing, saving}: Props) {
    return (
        <header className="wechat-composer__header">
            <button type="button" className="wechat-composer__back" onClick={onBack}>
                <ArrowLeftOutlined/> 返回默认页面
            </button>
            <div>
                <span className="wechat-composer__eyebrow">AI CONTENT STUDIO</span>
                <h1>文章编辑器</h1>
                <p>拟定标题，剩下的内容交给 AI 完成。</p>
            </div>
            <div className="wechat-composer__header-actions">
                <button type="button" className="wechat-composer__new" onClick={onNew}><FileTextOutlined/> 新建</button>
                <button type="button" className="wechat-composer__new" onClick={onImport} disabled={importing}>
                    <UploadOutlined/> {importing ? '导入中…' : '导入 Word'}
                </button>
                <button type="button" className="wechat-composer__save" onClick={onSave} disabled={saving}>
                    <CheckOutlined/> {saving ? '保存中…' : '保存'}
                </button>
                <div className="wechat-composer__badge"><FileTextOutlined/> 微信公众号文章</div>
            </div>
        </header>
    );
}
