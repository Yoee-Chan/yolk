import {useMemo, useRef, useState} from 'react';
import {message} from 'antd';
import {desktopApi} from '../platform/desktopApi';
import ArticleActionBar from './wechat-article/ArticleActionBar';
import ArticleEditor from './wechat-article/ArticleEditor';
import ArticleLibraryModal from './wechat-article/ArticleLibraryModal';
import ArticlePreview from './wechat-article/ArticlePreview';
import ArticleSidebar from './wechat-article/ArticleSidebar';
import ArticleWorkspaceHeader from './wechat-article/ArticleWorkspaceHeader';
import ImageInsertModal from './wechat-article/ImageInsertModal';
import OutlineEditor from './wechat-article/OutlineEditor';
import {copyArticleToClipboard, exportArticleDocx} from './wechat-article/articleExport';
import {cleanArticleContent, markdownToHtml, outlineFromHtml, outlineToMarkdown} from './wechat-article/articleUtils';
import {useArticleDocuments} from './wechat-article/useArticleDocuments';
import {useArticleGeneration} from './wechat-article/useArticleGeneration';
import {useArticleImages} from './wechat-article/useArticleImages';
import {useEditorFormatting} from './wechat-article/useEditorFormatting';
import '../css/WeChatArticleComposer.css';

type WeChatArticleComposerProps = {
    onBack: () => void;
};

/**
 * 编排页只做「组装」：稿件生命周期、编辑器能力、AI 生成、配图分别在自己的 hook / 组件里，
 * 这里负责把它们的返回值接到界面与事件上。
 */
export default function WeChatArticleComposer({onBack}: WeChatArticleComposerProps) {
    const [importing, setImporting] = useState(false);
    // 换稿时编辑器需要清缓存，用一个 ref 桥接两个 hook 的先后顺序
    const resetEditorRef = useRef<() => void>(() => undefined);

    const documents = useArticleDocuments({onDraftApplied: () => resetEditorRef.current()});
    const editor = useEditorFormatting({
        title: documents.title,
        content: documents.content,
        onContentChange: documents.setContent,
    });
    resetEditorRef.current = editor.resetEditorState;

    const {generating, generate} = useArticleGeneration((text, clean) => {
        documents.setContent((previous) => (clean ? cleanArticleContent(previous + text) : previous + text));
    });
    const images = useArticleImages({
        title: documents.title,
        appendContent: (markdown) => documents.setContent((previous) => previous.trim() + markdown),
    });

    const outline = useMemo(() => outlineToMarkdown(documents.outlineTree), [documents.outlineTree]);

    const handleGenerate = () => {
        const willStart = Boolean(documents.title.trim()) && !generating;
        if (willStart) documents.setContent('');
        generate({title: documents.title, subtitle: documents.subtitle, outline});
    };

    const handleCreateArticle = async () => {
        await documents.createArticle();
        editor.setEditingContent(false);
    };

    const handleSelectFromLibrary = async (id: string) => {
        await documents.switchArticle(id);
        documents.setLibraryOpen(false);
    };

    const importWordDocument = async () => {
        setImporting(true);
        try {
            const imported = await desktopApi.importWechatDocx();
            if (!imported) return;
            const html = markdownToHtml(imported.markdown);
            documents.setTitle(imported.title);
            documents.setSubtitle('');
            documents.setOutlineTree(outlineFromHtml(html));
            documents.setContent(imported.markdown);
            editor.applyEditorHtml(html);
            editor.setEditingContent(true);
            message.success(`已导入 Word 文档：${imported.fileName}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : 'Word 文档导入失败');
        } finally {
            setImporting(false);
        }
    };

    return (
        <section className="wechat-composer">
            <ArticleWorkspaceHeader
                onBack={() => { void documents.saveDraft(); onBack(); }}
                onNew={() => void handleCreateArticle()}
                onImport={() => void importWordDocument()}
                onSave={() => void documents.saveDraft(true)}
                importing={importing}
                saving={documents.saving}
            />

            <div className="wechat-composer__workspace">
                <ArticleSidebar
                    title={documents.title}
                    subtitle={documents.subtitle}
                    outlineTree={documents.outlineTree}
                    generating={generating}
                    hasContent={Boolean(documents.content)}
                    onTitleChange={documents.setTitle}
                    onSubtitleChange={documents.setSubtitle}
                    onOutlineChange={documents.updateOutlineText}
                    onOutlineAdd={documents.addOutlineNode}
                    onOutlineRemove={documents.removeOutlineNode}
                    onGenerate={handleGenerate}
                    articles={documents.articles}
                    activeArticleId={documents.activeArticleId}
                    articlesLoading={documents.articlesLoading}
                    onSelectArticle={(id) => void documents.switchArticle(id)}
                    onNewArticle={() => void handleCreateArticle()}
                    onDeleteArticle={documents.deleteArticle}
                    onOpenArticleLibrary={() => documents.setLibraryOpen(true)}
                />

                <article className="wechat-article">
                    <ArticleActionBar
                        generating={generating}
                        hasContent={Boolean(documents.content)}
                        editing={editor.editingContent}
                        lastSavedAt={documents.lastSavedAt}
                        onToggleEditing={editor.toggleEditing}
                        onExportWord={() => void exportArticleDocx(documents.title, documents.content)}
                        onCopyAll={() => void copyArticleToClipboard(documents.content)}
                    />
                    <div className="wechat-article__canvas">
                        {editor.editingContent ? (
                            <ArticleEditor
                                editorRef={editor.editorRef}
                                title={documents.title}
                                subtitle={documents.subtitle}
                                onTitleChange={documents.setTitle}
                                onSubtitleChange={documents.setSubtitle}
                                editorHtml={editor.editorHtml}
                                fontSize={editor.fontSize}
                                fontFamily={editor.fontFamily}
                                textColor={editor.textColor}
                                boldMode={editor.boldMode}
                                colorPaletteOpen={editor.colorPaletteOpen}
                                customHexColor={editor.customHexColor}
                                customRgbColor={editor.customRgbColor}
                                annotation={editor.annotation}
                                selectedText={editor.selectedText}
                                annotationMenu={editor.annotationMenu}
                                annotationLoading={editor.annotationLoading}
                                onRememberSelection={editor.rememberEditorSelection}
                                onFocus={editor.handleEditorFocus}
                                onInput={editor.handleEditorInput}
                                onContextMenu={editor.openAnnotationMenu}
                                onToggleBold={editor.toggleBold}
                                onToggleUnderline={editor.toggleUnderline}
                                onToggleItalic={editor.toggleItalic}
                                onToggleStrikeThrough={editor.toggleStrikeThrough}
                                onApplyBackgroundColor={editor.applyBackgroundColor}
                                onApplyBlockCommand={editor.applyBlockCommand}
                                headingLevel={editor.headingLevel}
                                onHeadingChange={editor.changeHeadingLevel}
                                onInsertLink={editor.insertLink}
                                onFontSizeChange={editor.changeEditorFontSize}
                                onFontFamilyChange={editor.changeEditorFontFamily}
                                onToggleColorPalette={editor.toggleColorPalette}
                                onTextColorChange={editor.changeTextColor}
                                onHexColorChange={editor.setCustomHexColor}
                                onRgbColorChange={editor.setCustomRgbColor}
                                onApplyHexColor={editor.applyCustomHexColor}
                                onApplyRgbColor={editor.applyCustomRgbColor}
                                onOpenImageModal={() => images.setOpen(true)}
                                onAnnotationChange={editor.setAnnotation}
                                onCloseAnnotation={editor.closeAnnotationMenu}
                                onAnnotate={() => void editor.annotateSelectedText()}
                            />
                        ) : <ArticlePreview title={documents.title} subtitle={documents.subtitle} content={documents.content}/>}
                    </div>
                </article>

                <aside className="wechat-composer__outline-panel" aria-label="文章大纲">
                    <div className="wechat-composer__outline-panel-title">
                        大纲 <span>{documents.outlineTree.length ? `${documents.outlineTree.length} 个章节` : '暂无章节'}</span>
                    </div>
                    <OutlineEditor
                        nodes={documents.outlineTree}
                        onChange={documents.updateOutlineText}
                        onAdd={documents.addOutlineNode}
                        onRemove={documents.removeOutlineNode}
                    />
                    {!documents.outlineTree.length ? <p>生成文章后，这里会显示文章结构。</p> : null}
                </aside>
            </div>

            <ArticleLibraryModal
                open={documents.libraryOpen}
                articles={documents.articles}
                activeArticleId={documents.activeArticleId}
                activeTitle={documents.title}
                onClose={() => documents.setLibraryOpen(false)}
                onSelect={(id) => void handleSelectFromLibrary(id)}
                onDelete={documents.deleteArticle}
                onCreate={() => { void handleCreateArticle(); documents.setLibraryOpen(false); }}
            />

            <ImageInsertModal
                open={images.open}
                activeTab={images.tab}
                imageUrl={images.imageUrl}
                caption={images.caption}
                prompt={images.prompt}
                loading={images.loading}
                onClose={() => images.setOpen(false)}
                onTabChange={images.setTab}
                onImageUrlChange={images.setImageUrl}
                onCaptionChange={images.setCaption}
                onPromptChange={images.setPrompt}
                onInsert={images.insertImage}
                onSearchInsert={images.searchInsert}
                onGenerate={() => void images.createAiImage()}
            />
        </section>
    );
}
