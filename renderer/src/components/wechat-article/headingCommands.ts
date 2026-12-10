export type HeadingPreset = {level: number; tag: 'p' | 'h1' | 'h2' | 'h3'; fontSize?: string; margin?: string};

export const HEADING_PRESETS: HeadingPreset[] = [
    {level: 0, tag: 'p'},
    {level: 1, tag: 'h1', fontSize: '24px', margin: '28px 0 12px'},
    {level: 2, tag: 'h2', fontSize: '20px', margin: '24px 0 10px'},
    {level: 3, tag: 'h3', fontSize: '17px', margin: '20px 0 8px'},
];

const HEADING_TAGS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'DIV'];
const HEADING_TAG_SET = new Set(HEADING_TAGS);

/** 找出选区命中的正文块：只取最内层的块，父容器交给子块自己处理 */
function collectHeadingBlocks(root: HTMLElement, range: Range): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(HEADING_TAGS.join(',').toLowerCase()))
        .filter((node) => (range.collapsed ? node.contains(range.startContainer) : range.intersectsNode(node)))
        .filter((node) => !Array.from(node.children).some((child) => HEADING_TAG_SET.has((child as HTMLElement).tagName)));
}

/** 选区的纯文本偏移：块元素被替换后，用它把光标/选区原样放回去 */
function measureTextOffsets(root: HTMLElement, range: Range) {
    const offsetOf = (node: Node, offset: number) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let total = 0;
        let current = walker.nextNode();
        while (current) {
            if (current === node) return total + offset;
            total += current.textContent?.length ?? 0;
            current = walker.nextNode();
        }
        return total;
    };
    return {start: offsetOf(range.startContainer, range.startOffset), end: offsetOf(range.endContainer, range.endOffset)};
}

function rangeFromTextOffsets(root: HTMLElement, start: number, end: number): Range | null {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let total = 0;
    let startNode: Text | null = null;
    let startOffset = 0;
    let endNode: Text | null = null;
    let endOffset = 0;
    let current = walker.nextNode();
    while (current) {
        const text = current as Text;
        const length = text.data.length;
        if (!startNode && start <= total + length) {
            startNode = text;
            startOffset = Math.max(0, start - total);
        }
        if (!endNode && end <= total + length) {
            endNode = text;
            endOffset = Math.max(0, end - total);
        }
        total += length;
        if (startNode && endNode) break;
        current = walker.nextNode();
    }
    if (!startNode || !endNode) return null;
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
}

/** 光标所在的标题级别，用来同步工具栏下拉框 */
export function headingLevelFromNode(editor: HTMLElement | null, node: Node | null): number {
    let current: Node | null = node;
    while (current && current !== editor) {
        if (current.nodeType === Node.ELEMENT_NODE) {
            const tag = (current as HTMLElement).tagName;
            if (tag === 'H1') return 1;
            if (tag === 'H2') return 2;
            if (tag === 'H3') return 3;
            if (tag === 'P' || tag === 'DIV') return 0;
        }
        current = current.parentNode;
    }
    return 0;
}

/**
 * 把选区（或光标所在段落）换成目标标题级别。
 * 用「换标签」而不是 execCommand('formatBlock')：正文不会丢，也不依赖浏览器的选区重算。
 * 返回需要恢复的选区，调用方负责写回 selection。
 */
export function applyHeadingToRange(editor: HTMLElement, range: Range, preset: HeadingPreset): {range: Range | null; selectedText: string} {
    const targets = collectHeadingBlocks(editor, range);
    const offsets = measureTextOffsets(editor, range);
    let lastBlock: HTMLElement | null = null;

    const styleBlock = (block: HTMLElement) => {
        if (preset.level === 0) {
            ['display', 'line-height', 'margin', 'font-size', 'font-weight'].forEach((property) => block.style.removeProperty(property));
            return;
        }
        // 样式表默认隐藏 H1（AI 稿件首行标题），内联样式保证用户手设的标题在编辑区与预览里都可见
        block.style.display = 'block';
        block.style.lineHeight = '1.4';
        block.style.margin = preset.margin ?? '';
        block.style.fontSize = preset.fontSize ?? '';
        block.style.fontWeight = '700';
    };

    targets.forEach((block) => {
        const replacement = document.createElement(preset.tag);
        replacement.innerHTML = block.innerHTML || '<br>';
        styleBlock(replacement);
        block.replaceWith(replacement);
        lastBlock = replacement;
    });

    if (!targets.length) {
        const block = document.createElement(preset.tag);
        block.innerHTML = '<br>';
        styleBlock(block);
        editor.appendChild(block);
        lastBlock = block;
    }

    const restored = targets.length ? rangeFromTextOffsets(editor, offsets.start, offsets.end) : null;
    // 空段落没有文本节点，偏移还原会把光标丢到上一段，这时退回到目标块末尾
    const restoredInsideTarget = Boolean(restored && lastBlock && lastBlock.contains(restored.startContainer));
    if (restored && (restoredInsideTarget || !range.collapsed)) {
        return {range: restored, selectedText: restored.collapsed ? '' : restored.toString()};
    }
    if (lastBlock) {
        const caret = document.createRange();
        caret.selectNodeContents(lastBlock);
        caret.collapse(false);
        return {range: caret, selectedText: ''};
    }
    return {range: null, selectedText: ''};
}
