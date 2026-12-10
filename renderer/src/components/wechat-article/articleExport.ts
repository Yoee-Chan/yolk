import {message} from 'antd';
import {AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun} from 'docx';
import {desktopApi} from '../../platform/desktopApi';
import {cleanArticleContent, htmlToMarkdown, isRichArticleContent, markdownToHtml} from './articleUtils';

function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

/** 导出 Word 兼容的 DOCX：按正文 HTML 的标签层级生成段落，弹「另存为」让用户选择保存路径 */
export async function exportArticleDocx(title: string, content: string) {
    const source = isRichArticleContent(content) ? content : markdownToHtml(content);
    const root = document.createElement('div');
    root.innerHTML = source;
    const paragraphs: Paragraph[] = [];
    const addInline = (node: Node, formatting: {bold?: boolean; underline?: boolean} = {}): TextRun[] => Array.from(node.childNodes).flatMap((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
            return [new TextRun({
                text: child.textContent ?? '',
                font: 'Microsoft YaHei',
                size: 28,
                bold: formatting.bold,
                underline: formatting.underline ? {} : undefined,
            })];
        }
        if (child.nodeType !== Node.ELEMENT_NODE) return [];
        const element = child as HTMLElement;
        return addInline(element, {
            bold: formatting.bold || element.tagName === 'STRONG' || element.tagName === 'B',
            underline: formatting.underline || element.tagName === 'U',
        });
    });
    Array.from(root.children).forEach((element) => {
        const node = element as HTMLElement;
        const text = node.textContent?.trim() ?? '';
        if (!text && node.tagName !== 'IMG') return;
        const heading = /^H([1-3])$/.test(node.tagName) ? Number(node.tagName.slice(1)) : 0;
        const runs = addInline(node);
        paragraphs.push(new Paragraph({
            children: runs,
            heading: heading === 1 ? HeadingLevel.HEADING_1 : heading === 2 ? HeadingLevel.HEADING_2 : heading === 3 ? HeadingLevel.HEADING_3 : undefined,
            alignment: heading === 1 ? AlignmentType.CENTER : undefined,
            spacing: {line: 360, after: heading ? 240 : 180},
            style: heading ? undefined : 'Normal',
        }));
    });
    const doc = new Document({styles: {default: {document: {run: {font: 'Microsoft YaHei', size: 28}, paragraph: {spacing: {line: 360}}}}}, sections: [{children: paragraphs}]});
    const blob = await Packer.toBlob(doc);

    const dataUrl = await blobToBase64(blob);
    const base64 = dataUrl.split(',')[1];
    const fileName = `${title.trim() || '微信公众号文章'}.docx`;

    // Tauri 桌面版：弹「另存为」对话框，让用户自己选保存路径
    if (desktopApi.saveDocxFile) {
        const saved = await desktopApi.saveDocxFile(fileName, base64);
        if (saved) {
            message.success(`Word 已保存到：${saved}`);
            return;
        }
        // 用户取消：静默返回，不提示
        return;
    }

    // 非桌面端回退：浏览器直接下载（无法选择路径）
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
    message.success('Word 兼容 DOCX 已导出');
}

/** 复制带格式的全文，粘到公众号编辑器里样式不会丢 */
export async function copyArticleToClipboard(content: string) {
    if (!content.trim()) return;
    const isRichContent = isRichArticleContent(content);
    const plainText = isRichContent ? htmlToMarkdown(content) : cleanArticleContent(content);
    const copyRoot = document.createElement('div');
    copyRoot.innerHTML = isRichContent ? content : markdownToHtml(plainText);
    copyRoot.style.cssText = "max-width:100%; box-sizing:border-box; font-family:ui-sans-serif,system-ui,'Microsoft YaHei','Noto Sans SC',sans-serif; line-height:1.9; color:#303238; overflow-wrap:anywhere; word-break:break-word";
    copyRoot.querySelectorAll('img').forEach((image) => {
        image.removeAttribute('width');
        image.removeAttribute('height');
        image.style.cssText = 'display:block; width:auto; max-width:100%; height:auto; margin:22px auto;';
    });
    copyRoot.querySelectorAll('table').forEach((table) => {
        table.style.cssText = 'width:100%; max-width:100%; box-sizing:border-box; border-collapse:collapse;';
    });
    const html = copyRoot.outerHTML;
    try {
        await navigator.clipboard.write([
            new ClipboardItem({
                'text/html': new Blob([html], {type: 'text/html'}),
                'text/plain': new Blob([plainText], {type: 'text/plain'}),
            }),
        ]);
    } catch {
        await navigator.clipboard.writeText(plainText);
    }
    message.success('文章已复制，可直接粘贴到公众号编辑器');
}
