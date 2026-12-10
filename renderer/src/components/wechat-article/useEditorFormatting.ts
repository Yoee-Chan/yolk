import {useCallback, useEffect, useRef, useState} from 'react';
import {message} from 'antd';
import {htmlToMarkdown, isRichArticleContent, markdownToHtml} from './articleUtils';
import {HEADING_PRESETS, applyHeadingToRange, headingLevelFromNode} from './headingCommands';
import type {AnnotationMenuPosition} from './types';

export type EditorCommand = 'bold' | 'underline' | 'italic' | 'strikeThrough' | 'fontName' | 'foreColor' | 'backColor';
export type BlockCommand = 'justifyLeft' | 'justifyCenter' | 'justifyRight' | 'insertOrderedList' | 'insertUnorderedList';

type Options = {
    title: string;
    content: string;
    /** 正文 HTML 的唯一出口，编辑器每次改动都会写回稿件 */
    onContentChange: (html: string) => void;
};

/**
 * 富文本编辑器的一切：编辑态、选区记忆、工具栏指令、AI 批注。
 * 正文 HTML 只通过 onContentChange 交给外部，这里不持有稿件状态。
 */
export function useEditorFormatting({title, content, onContentChange}: Options) {
    const [editingContent, setEditingContent] = useState(false);
    const [editorHtml, setEditorHtml] = useState('');
    const [headingLevel, setHeadingLevel] = useState(0);
    const [fontSize, setFontSize] = useState(14);
    const [fontFamily, setFontFamily] = useState("'Microsoft YaHei', sans-serif");
    const [textColor, setTextColor] = useState('#293548');
    const [colorPaletteOpen, setColorPaletteOpen] = useState(false);
    const [customHexColor, setCustomHexColor] = useState('#293548');
    const [customRgbColor, setCustomRgbColor] = useState('41, 53, 72');
    const [boldMode, setBoldMode] = useState(false);
    const [selectedText, setSelectedText] = useState('');
    const [annotation, setAnnotation] = useState('');
    const [annotationMenu, setAnnotationMenu] = useState<AnnotationMenuPosition | null>(null);
    const [annotationLoading, setAnnotationLoading] = useState(false);
    const editorHtmlRef = useRef('');
    const editorRef = useRef<HTMLDivElement>(null);
    const selectionRangeRef = useRef<Range | null>(null);
    const contentRef = useRef(content);
    const titleRef = useRef(title);
    contentRef.current = content;
    titleRef.current = title;

    const syncEditorHtml = useCallback((html: string) => {
        // 空选区套样式时会塞一个零宽空格当「打字锚点」，存进正文前去掉
        const cleaned = html.replace(/\u200B/g, '');
        editorHtmlRef.current = cleaned;
        onContentChange(cleaned);
    }, [onContentChange]);

    const restoreEditorSelection = () => {
        const range = selectionRangeRef.current;
        if (!range) return;
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    };

    const rememberEditorSelection = () => {
        const selection = window.getSelection();
        const editor = editorRef.current;
        if (!selection?.rangeCount || !editor) return;

        const range = selection.getRangeAt(0);
        if (editor.contains(range.startContainer)) setHeadingLevel(headingLevelFromNode(editor, range.startContainer));
        if (!range.collapsed && editor.contains(range.startContainer) && editor.contains(range.endContainer)) {
            selectionRangeRef.current = range.cloneRange();
            setSelectedText(selection.toString());
        }
    };

    // 事件监听只挂一次，回调走 ref，避免反复解绑
    const rememberRef = useRef(rememberEditorSelection);
    rememberRef.current = rememberEditorSelection;
    useEffect(() => {
        const handler = () => rememberRef.current();
        document.addEventListener('selectionchange', handler);
        return () => document.removeEventListener('selectionchange', handler);
    }, []);

    const openAnnotationMenu = (event: React.MouseEvent<HTMLDivElement>) => {
        rememberEditorSelection();
        const selection = window.getSelection();
        const text = selection?.toString().trim() ?? '';
        if (!text || !selectionRangeRef.current) {
            setAnnotationMenu(null);
            return;
        }
        event.preventDefault();
        setSelectedText(text);
        const menuWidth = Math.min(360, window.innerWidth - 24);
        const x = Math.min(Math.max(12, event.clientX), window.innerWidth - menuWidth - 12);
        const placement = event.clientY > window.innerHeight - 220 ? 'above' : 'below';
        setAnnotationMenu({x, y: event.clientY, placement});
    };

    const replaceSelectedText = (replacement: string) => {
        const editor = editorRef.current;
        const range = selectionRangeRef.current;
        if (!editor || !range || !replacement.trim()) return false;
        editor.focus();
        range.deleteContents();
        range.insertNode(document.createTextNode(replacement.trim()));
        syncEditorHtml(editor.innerHTML);
        selectionRangeRef.current = null;
        setSelectedText('');
        setAnnotationMenu(null);
        return true;
    };

    const annotateSelectedText = async () => {
        const selected = selectedText.trim();
        const instruction = annotation.trim();
        if (!selected || !instruction) {
            message.warning('请先选中文本并填写批注');
            return;
        }
        setAnnotationLoading(true);
        try {
            const result = await window.api.annotateWechatArticle({
                selectedText: selected,
                annotation: instruction,
                articleTitle: titleRef.current.trim(),
                articleContent: htmlToMarkdown(editorRef.current?.innerHTML ?? contentRef.current),
            });
            const replacement = result.replacement
                .replace(/^```(?:text|markdown)?\s*/i, '')
                .replace(/\s*```$/i, '')
                .replace(/^\s*(?:替换文本|修改后文本|最终文本)\s*[:：]\s*/i, '')
                .trim();
            if (!replacement || replacement.includes('[系统]') || replacement.includes('正在评估是否需要权限')) {
                throw new Error('批注模型返回了无效内容，请重试');
            }
            replaceSelectedText(replacement);
            setAnnotation('');
            message.success('已根据批注更新选中文本');
        } catch (error) {
            const detail = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
            message.error(detail || '批注修改失败');
        } finally {
            setAnnotationLoading(false);
        }
    };

    /** 解析当前要操作的选区：优先实时选区，其次工具栏按下前记住的选区 */
    const resolveEditorRange = (): Range | null => {
        const editor = editorRef.current;
        if (!editor) return null;
        const liveSelection = window.getSelection();
        const liveRange = liveSelection?.rangeCount && editor.contains(liveSelection.anchorNode)
            ? liveSelection.getRangeAt(0).cloneRange()
            : null;
        const range = liveRange ?? selectionRangeRef.current;
        if (!range || !editor.contains(range.commonAncestorContainer)) return null;
        return range;
    };

    const focusEditorRange = (range: Range) => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.focus();
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    };

    const applyEditorCommand = (command: EditorCommand, value?: string) => {
        const editor = editorRef.current;
        const range = resolveEditorRange();
        if (!editor || !range) {
            message.info('请先把光标放在文章正文中');
            return;
        }

        // 光标没有选中内容时，格式要落成「接下来输入的文字」的样式
        const collapsed = range.collapsed;
        focusEditorRange(range);
        if (command === 'bold' || command === 'underline' || command === 'italic' || command === 'strikeThrough') {
            document.execCommand('styleWithCSS', false, 'true');
            document.execCommand(command, false);
        } else {
            const wrapper = document.createElement('span');
            if (command === 'fontName') wrapper.style.fontFamily = value ?? fontFamily;
            if (command === 'foreColor') wrapper.style.color = value ?? textColor;
            if (command === 'backColor') wrapper.style.backgroundColor = value ?? '#fff2cc';
            wrapper.appendChild(range.extractContents());
            if (collapsed) wrapper.appendChild(document.createTextNode('\u200B'));
            range.insertNode(wrapper);
            const selectedRange = document.createRange();
            selectedRange.selectNodeContents(wrapper);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(selectedRange);
            selectionRangeRef.current = selectedRange.cloneRange();
        }
        syncEditorHtml(editor.innerHTML);
    };

    const applyBlockCommand = (command: BlockCommand) => {
        const editor = editorRef.current;
        const range = resolveEditorRange();
        if (!editor || !range) {
            message.info('请先将光标放在文章正文中');
            return;
        }
        focusEditorRange(range);
        document.execCommand('styleWithCSS', false, 'true');
        document.execCommand(command, false);
        syncEditorHtml(editor.innerHTML);
    };

    const changeHeadingLevel = (level: number) => {
        const editor = editorRef.current;
        const preset = HEADING_PRESETS[level] ?? HEADING_PRESETS[0];
        const range = resolveEditorRange();
        if (!editor || !range) {
            message.info('请先将光标放在文章正文中');
            return;
        }
        focusEditorRange(range);
        const result = applyHeadingToRange(editor, range, preset);
        if (result.range) {
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(result.range);
            selectionRangeRef.current = result.range.cloneRange();
        }
        setSelectedText(result.selectedText);
        setHeadingLevel(preset.level);
        syncEditorHtml(editor.innerHTML);
    };

    const insertLink = () => {
        const editor = editorRef.current;
        const range = selectionRangeRef.current;
        if (!editor || !range || range.collapsed || !editor.contains(range.commonAncestorContainer)) {
            message.info('请先选中需要添加链接的文字');
            return;
        }
        const url = window.prompt('请输入链接地址', 'https://');
        if (!url?.trim()) return;
        editor.focus();
        restoreEditorSelection();
        document.execCommand('createLink', false, url.trim());
        syncEditorHtml(editor.innerHTML);
    };

    const toggleBold = () => applyEditorCommand('bold');
    const toggleUnderline = () => applyEditorCommand('underline');
    const toggleItalic = () => applyEditorCommand('italic');
    const toggleStrikeThrough = () => applyEditorCommand('strikeThrough');
    const applyBackgroundColor = (value: string) => applyEditorCommand('backColor', value);

    const changeEditorFontFamily = (value: string) => {
        setFontFamily(value);
        applyEditorCommand('fontName', value);
    };

    const changeEditorTextColor = (value: string) => {
        // 没选中文字时也能点：格式会落成「接下来输入的文字」的颜色
        setTextColor(value);
        setCustomHexColor(value);
        const normalized = value.replace('#', '');
        const red = Number.parseInt(normalized.slice(0, 2), 16);
        const green = Number.parseInt(normalized.slice(2, 4), 16);
        const blue = Number.parseInt(normalized.slice(4, 6), 16);
        setCustomRgbColor(`${red}, ${green}, ${blue}`);
        applyEditorCommand('foreColor', value);
    };

    const applyCustomHexColor = () => {
        const normalized = customHexColor.trim().replace(/^#/, '');
        if (!/^[\da-fA-F]{6}$/.test(normalized)) {
            message.warning('请输入 6 位十六进制颜色，例如 #293548');
            return;
        }
        changeEditorTextColor(`#${normalized}`);
    };

    const applyCustomRgbColor = () => {
        const values = customRgbColor.match(/\d+/g)?.map(Number) ?? [];
        if (values.length !== 3 || values.some((value) => value < 0 || value > 255)) {
            message.warning('请输入 0—255 之间的 RGB 值，例如 41, 53, 72');
            return;
        }
        changeEditorTextColor(`#${values.map((value) => value.toString(16).padStart(2, '0')).join('')}`);
    };

    const changeEditorFontSize = (value: number) => {
        const editor = editorRef.current;
        const range = resolveEditorRange();
        if (!editor || !range) {
            message.info('请先在文章中选中需要调整字号的文字');
            return;
        }

        // 光标为空时插入一个空 span 作为「打字锚点」，接下来输入的文字就是这个字号
        const collapsed = range.collapsed;
        focusEditorRange(range);
        const selectedContent = range.extractContents();
        const span = document.createElement('span');
        span.style.fontSize = `${value}px`;
        span.appendChild(selectedContent);
        if (collapsed) span.appendChild(document.createTextNode('\u200B'));
        range.insertNode(span);

        const selection = window.getSelection();
        const selectedRange = document.createRange();
        selectedRange.selectNodeContents(span);
        selection?.removeAllRanges();
        selection?.addRange(selectedRange);
        selectionRangeRef.current = selectedRange.cloneRange();
        setFontSize(value);
        syncEditorHtml(editor.innerHTML);
    };

    /** 进入编辑态：标记缓存失效，交给下面的 effect 重建 HTML */
    const startEditing = () => {
        editorHtmlRef.current = '';
        setEditingContent(true);
    };

    const toggleEditing = () => {
        if (editingContent) {
            setEditingContent(false);
            return;
        }
        startEditing();
    };

    /** 换稿件时：清掉上一份稿件的 HTML 缓存与临时选区状态 */
    const resetEditorState = useCallback(() => {
        editorHtmlRef.current = '';
        setEditorHtml('');
        setBoldMode(false);
        setAnnotationMenu(null);
        setSelectedText('');
        selectionRangeRef.current = null;
    }, []);

    /** 用外部给定 HTML 强制刷新编辑区（导入 Word、重新生成之后等） */
    const applyEditorHtml = (html: string) => {
        editorHtmlRef.current = html;
        setEditorHtml(html);
    };

    const handleEditorFocus = () => {
        if (editorHtmlRef.current) return;
        const source = contentRef.current;
        applyEditorHtml(isRichArticleContent(source) ? source : markdownToHtml(source));
    };

    const handleEditorInput = (html: string) => {
        rememberEditorSelection();
        syncEditorHtml(html);
    };

    // 正文变了（生成、导入、切稿）而编辑区还没建 HTML 时补一次
    useEffect(() => {
        if (!editingContent || !content || editorHtmlRef.current) return;
        applyEditorHtml(isRichArticleContent(content) ? content : markdownToHtml(content));
    }, [content, editingContent]);

    return {
        // 编辑态
        editingContent,
        setEditingContent,
        toggleEditing,
        startEditing,
        resetEditorState,
        applyEditorHtml,
        // 编辑器
        editorRef,
        editorHtml,
        fontSize,
        fontFamily,
        boldMode,
        headingLevel,
        selectedText,
        annotation,
        annotationMenu,
        annotationLoading,
        colorPaletteOpen,
        customHexColor,
        customRgbColor,
        textColor,
        setCustomHexColor,
        setCustomRgbColor,
        setAnnotation,
        // 编辑器回调
        handleEditorFocus,
        handleEditorInput,
        rememberEditorSelection,
        openAnnotationMenu,
        closeAnnotationMenu: () => setAnnotationMenu(null),
        annotateSelectedText,
        toggleColorPalette: () => setColorPaletteOpen((open) => !open),
        changeTextColor: (value: string) => {
            changeEditorTextColor(value);
            setColorPaletteOpen(false);
        },
        toggleBold,
        toggleUnderline,
        toggleItalic,
        toggleStrikeThrough,
        applyBackgroundColor,
        applyBlockCommand,
        changeHeadingLevel,
        insertLink,
        changeEditorFontSize,
        changeEditorFontFamily,
        applyCustomHexColor,
        applyCustomRgbColor,
    };
}
