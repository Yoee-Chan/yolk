import JSZip from 'jszip';
import { DOMParser, type Element as XmlElement, type Node as XmlNode } from '@xmldom/xmldom';
import type {
    Alignment,
    BlockSpec,
    DocumentFormatProfile,
    EmphasisMark,
    FontSpec,
    FontUnderline,
    LineSpacingRule,
    OutlineLevel,
    ParagraphSpec,
    ParsedFormat,
    SectionRole,
    StructureSkeletonLine,
} from './types';
import { SECTION_META, SECTION_ORDER } from './presets';

/**
 * 从参考 Word 文档里读取排版要求。
 *
 * 读取顺序与 Word 的样式优先级一致：
 *   文档默认（docDefaults） → 样式继承链（basedOn） → 段落直接格式（首段落为准）
 * 解析不到的角色保留 `base`（当前模板）里的值，保证结果永远是完整可用的规格。
 */

const parser = new DOMParser();
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

type PartialFont = Partial<FontSpec>;
type PartialParagraph = Partial<ParagraphSpec>;
type RawIndents = {
    firstLinePt?: number;
    hangingPt?: number;
    leftPt?: number;
    rightPt?: number;
};
type BlockFormatting = {
    font: PartialFont;
    paragraph: PartialParagraph;
    indent?: RawIndents;
};
type StyleInfo = {
    id: string;
    name: string;
    basedOn: string;
    formatting: BlockFormatting;
};

function localName(node: unknown): string {
    const el = node as XmlElement;
    return el.localName || (el.nodeName?.split(':').pop() ?? el.nodeName);
}

function childNodesOf(node: unknown): XmlNode[] {
    return Array.from(((node as { childNodes?: ArrayLike<XmlNode> })?.childNodes ?? []) as ArrayLike<XmlNode>);
}

function children(node: unknown, name: string): XmlElement[] {
    return childNodesOf(node).filter((c) => c.nodeType === 1 && localName(c) === name) as XmlElement[];
}

function firstChild(node: unknown, name: string): XmlElement | undefined {
    return children(node, name)[0];
}

function descendants(node: unknown, name: string): XmlElement[] {
    const out: XmlElement[] = [];
    const visit = (current: unknown) => {
        for (const child of childNodesOf(current)) {
            if (child.nodeType !== 1) continue;
            if (localName(child) === name) out.push(child as XmlElement);
            visit(child);
        }
    };
    visit(node);
    return out;
}

function attr(node: unknown, name: string): string {
    const el = node as XmlElement | undefined;
    if (!el) return '';
    return el.getAttributeNS?.(W_NS, name) || el.getAttribute?.(`w:${name}`) || el.getAttribute?.(name) || '';
}

function onOff(node: XmlElement | undefined): boolean | undefined {
    if (!node) return undefined;
    const val = attr(node, 'val');
    if (!val) return true;
    return !['0', 'false', 'off'].includes(val.toLowerCase());
}

function halfPointToPt(value: string): number | undefined {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    return Math.round((n / 2) * 10) / 10;
}

function twipsToPt(value: string): number | undefined {
    const n = Number(value);
    if (!Number.isFinite(n)) return undefined;
    return Math.round((n / 20) * 10) / 10;
}

function twipsToCm(value: string | undefined): number | undefined {
    if (value === undefined) return undefined;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return undefined;
    return Math.round((n / 1440) * 2.54 * 100) / 100;
}

const ALIGN_MAP: Record<string, Alignment> = {
    left: 'left',
    start: 'left',
    center: 'center',
    right: 'right',
    end: 'right',
    both: 'justify',
    justify: 'justify',
    distribute: 'distribute',
};

const HIGHLIGHT_MAP: Record<string, string> = {
    yellow: '#FFFF00',
    green: '#00FF00',
    cyan: '#00FFFF',
    magenta: '#FF00FF',
    blue: '#0000FF',
    red: '#FF0000',
    darkBlue: '#000080',
    darkCyan: '#008080',
    darkGreen: '#008000',
    darkMagenta: '#800080',
    darkRed: '#800000',
    darkYellow: '#808000',
    lightGray: '#C0C0C0',
    gray25: '#C0C0C0',
    gray50: '#808080',
    black: '#000000',
    white: '#FFFFFF',
};

const UNDERLINE_MAP: Record<string, FontUnderline> = {
    none: 'none',
    single: 'single',
    words: 'words',
    double: 'double',
    dotted: 'dotted',
    thick: 'thick',
    dash: 'dash',
    wave: 'wave',
};

const EMPHASIS_MAP: Record<string, EmphasisMark> = {
    none: 'none',
    dot: 'dot',
    comma: 'comma',
    circle: 'circle',
    underDot: 'underDot',
};

function readRunFormatting(rPr: unknown): PartialFont {
    const font: PartialFont = {};
    if (!rPr) return font;

    const fonts = firstChild(rPr, 'rFonts');
    if (fonts) {
        const eastAsia = attr(fonts, 'eastAsia');
        const ascii = attr(fonts, 'ascii') || attr(fonts, 'hAnsi');
        if (eastAsia) font.eastAsiaFont = eastAsia;
        if (ascii) font.asciiFont = ascii;
    }

    const size = halfPointToPt(attr(firstChild(rPr, 'sz'), 'val'));
    if (size) font.sizePt = size;

    const color = attr(firstChild(rPr, 'color'), 'val');
    if (color && color.toLowerCase() !== 'auto') font.color = `#${color.toUpperCase()}`;

    const bold = onOff(firstChild(rPr, 'b'));
    if (bold !== undefined) font.bold = bold;
    const italic = onOff(firstChild(rPr, 'i'));
    if (italic !== undefined) font.italic = italic;
    const strike = onOff(firstChild(rPr, 'strike'));
    if (strike !== undefined) font.strikethrough = strike;
    const dstrike = onOff(firstChild(rPr, 'dstrike'));
    if (dstrike !== undefined) font.doubleStrikethrough = dstrike;
    const caps = onOff(firstChild(rPr, 'caps'));
    if (caps !== undefined) font.allCaps = caps;
    const smallCaps = onOff(firstChild(rPr, 'smallCaps'));
    if (smallCaps !== undefined) font.smallCaps = smallCaps;
    const vanish = onOff(firstChild(rPr, 'vanish'));
    if (vanish !== undefined) font.hidden = vanish;

    const underlineNode = firstChild(rPr, 'u');
    if (underlineNode) {
        const u = attr(underlineNode, 'val');
        font.underline = UNDERLINE_MAP[u] ?? (onOff(underlineNode) === false ? 'none' : 'single');
    }

    const vertAlign = attr(firstChild(rPr, 'vertAlign'), 'val');
    if (vertAlign === 'superscript') {
        font.superscript = true;
        font.subscript = false;
    } else if (vertAlign === 'subscript') {
        font.subscript = true;
        font.superscript = false;
    }

    const highlight = attr(firstChild(rPr, 'highlight'), 'val');
    if (highlight && highlight !== 'none' && HIGHLIGHT_MAP[highlight]) {
        font.highlightColor = HIGHLIGHT_MAP[highlight];
    }

    const scale = Number(attr(firstChild(rPr, 'w'), 'val'));
    if (Number.isFinite(scale) && scale > 0) font.characterScale = scale;

    const spacingPt = twipsToPt(attr(firstChild(rPr, 'spacing'), 'val'));
    if (spacingPt !== undefined) font.characterSpacingPt = spacingPt;

    const position = Number(attr(firstChild(rPr, 'position'), 'val'));
    if (Number.isFinite(position)) font.positionPt = Math.round((position / 2) * 10) / 10;

    const emphasis = attr(firstChild(rPr, 'em'), 'val');
    if (emphasis && EMPHASIS_MAP[emphasis]) font.emphasisMark = EMPHASIS_MAP[emphasis];

    return font;
}

function readParagraphFormatting(pPr: unknown): BlockFormatting {
    const result: BlockFormatting = { font: {}, paragraph: {} };
    if (!pPr) return result;

    const alignment = attr(firstChild(pPr, 'jc'), 'val');
    if (alignment && ALIGN_MAP[alignment]) result.paragraph.alignment = ALIGN_MAP[alignment];

    const spacing = firstChild(pPr, 'spacing');
    if (spacing) {
        const before = twipsToPt(attr(spacing, 'before'));
        if (before !== undefined) result.paragraph.spaceBeforePt = before;
        const after = twipsToPt(attr(spacing, 'after'));
        if (after !== undefined) result.paragraph.spaceAfterPt = after;
        const line = attr(spacing, 'line');
        const rule = attr(spacing, 'lineRule');
        const linePt = twipsToPt(line);
        if (linePt) {
            if (rule === 'exact') {
                result.paragraph.lineSpacingRule = 'exact' as LineSpacingRule;
                result.paragraph.lineSpacingPt = linePt;
            } else if (rule === 'atLeast') {
                result.paragraph.lineSpacingRule = 'atLeast' as LineSpacingRule;
                result.paragraph.lineSpacingPt = linePt;
            } else {
                // auto：240 = 单倍，360 = 1.5 倍，480 = 双倍
                const ratio = Math.round((linePt / 12) * 100) / 100;
                if (ratio === 1) result.paragraph.lineSpacingRule = 'single';
                else if (Math.abs(ratio - 1.5) < 0.05) result.paragraph.lineSpacingRule = 'oneHalf';
                else if (ratio === 2) result.paragraph.lineSpacingRule = 'double';
                else if (ratio > 0) {
                    result.paragraph.lineSpacingRule = 'multiple';
                    result.paragraph.lineSpacingPt = ratio;
                }
            }
        }
    }

    const ind = firstChild(pPr, 'ind');
    if (ind) {
        const indent: RawIndents = {};
        const firstLine = twipsToPt(attr(ind, 'firstLine'));
        if (firstLine) indent.firstLinePt = firstLine;
        const hanging = twipsToPt(attr(ind, 'hanging'));
        if (hanging) indent.hangingPt = hanging;
        const left = twipsToPt(attr(ind, 'left')) ?? twipsToPt(attr(ind, 'start'));
        if (left !== undefined) indent.leftPt = left;
        const right = twipsToPt(attr(ind, 'right')) ?? twipsToPt(attr(ind, 'end'));
        if (right !== undefined) indent.rightPt = right;
        result.indent = indent;
    }

    const outline = attr(firstChild(pPr, 'outlineLvl'), 'val');
    if (outline !== '') {
        const level = Number(outline);
        if (Number.isFinite(level)) {
            result.paragraph.outlineLevel = (level >= 0 && level <= 8 ? `level${level + 1}` : 'bodyText') as OutlineLevel;
        }
    }

    const keepNext = onOff(firstChild(pPr, 'keepNext'));
    if (keepNext !== undefined) result.paragraph.keepWithNext = keepNext;
    const keepLines = onOff(firstChild(pPr, 'keepLines'));
    if (keepLines !== undefined) result.paragraph.keepTogether = keepLines;
    const pageBreak = onOff(firstChild(pPr, 'pageBreakBefore'));
    if (pageBreak !== undefined) result.paragraph.pageBreakBefore = pageBreak;
    const widow = onOff(firstChild(pPr, 'widowControl'));
    if (widow !== undefined) result.paragraph.widowControl = widow;

    // 段落标记自身的字体格式也在 pPr/rPr 里
    result.font = readRunFormatting(firstChild(pPr, 'rPr'));
    return result;
}

function readStyleInfo(styleNode: XmlElement): StyleInfo {
    const id = attr(styleNode, 'styleId');
    const nameNode = firstChild(styleNode, 'name');
    const basedOn = attr(firstChild(styleNode, 'basedOn'), 'val');
    const pPr = firstChild(styleNode, 'pPr');
    const rPr = firstChild(styleNode, 'rPr');
    const formatting = readParagraphFormatting(pPr);
    formatting.font = { ...formatting.font, ...readRunFormatting(rPr) };
    return { id, name: attr(nameNode, 'val'), basedOn, formatting };
}

function flattenStyle(styles: Map<string, StyleInfo>, id: string, depth = 0): BlockFormatting {
    const style = styles.get(id);
    if (!style || depth > 12) return { font: {}, paragraph: {} };
    const base = style.basedOn ? flattenStyle(styles, style.basedOn, depth + 1) : { font: {}, paragraph: {} };
    return {
        font: { ...base.font, ...style.formatting.font },
        paragraph: { ...base.paragraph, ...style.formatting.paragraph },
        indent: { ...base.indent, ...style.formatting.indent },
    };
}

function findStyleId(styles: Map<string, StyleInfo>, candidates: string[]): string {
    for (const candidate of candidates) {
        for (const style of styles.values()) {
            if (style.id.toLowerCase() === candidate.toLowerCase()) return style.id;
        }
    }
    for (const candidate of candidates) {
        for (const style of styles.values()) {
            if (style.name.toLowerCase() === candidate.toLowerCase()) return style.id;
        }
    }
    return '';
}

const ROLE_STYLE_CANDIDATES: Record<SectionRole, string[]> = {
    title: ['Title', '标题'],
    heading1: ['Heading1', 'Heading 1', '标题 1', '标题1'],
    heading2: ['Heading2', 'Heading 2', '标题 2', '标题2'],
    heading3: ['Heading3', 'Heading 3', '标题 3', '标题3'],
    heading4: ['Heading4', 'Heading 4', '标题 4', '标题4'],
    heading5: ['Heading5', 'Heading 5', '标题 5', '标题5'],
    heading6: ['Heading6', 'Heading 6', '标题 6', '标题6'],
    body: ['Normal', '正文'],
    quote: ['Quote', 'IntenseQuote', '引用', '明显引用'],
    listParagraph: ['ListParagraph', '列表段落'],
    caption: ['Caption', '题注'],
    header: ['Header', '页眉'],
    footer: ['Footer', '页脚'],
    pageNumber: [],
};

function classifyParagraph(
    styleId: string,
    outlineLevel: string,
    styleNameById: Map<string, string>,
    styleOutline: (styleId: string) => string
): SectionRole | null {
    const styleName = (styleNameById.get(styleId) ?? '').trim();
    const normalizedName = styleName.replace(/[\s_-]/g, '').toLowerCase();
    const normalizedId = styleId.replace(/[\s_-]/g, '').toLowerCase();

    if (normalizedName === 'title' || normalizedName === '标题' || normalizedId === 'title') return 'title';

    // 中文版 Word 的内置标题样式 styleId 常常是 "1"、"2"，只能靠样式名识别
    const headingMatch =
        normalizedName.match(/^(?:heading|标题)([1-6])$/) ?? normalizedId.match(/^(?:heading|标题)([1-6])$/);
    if (headingMatch) return `heading${headingMatch[1]}` as SectionRole;

    if (normalizedName === 'quote' || normalizedName === 'intensequote' || normalizedId === 'quote') return 'quote';
    if (normalizedName === 'listparagraph' || normalizedId === 'listparagraph') return 'listParagraph';
    if (normalizedName === 'caption' || normalizedId === 'caption') return 'caption';
    if (normalizedName === 'header' || normalizedId === 'header') return 'header';
    if (normalizedName === 'footer' || normalizedId === 'footer') return 'footer';

    // 段落自身没有大纲级别时，用样式继承来的级别判断
    const effectiveOutline = outlineLevel !== '' ? outlineLevel : styleOutline(styleId);
    if (effectiveOutline !== '') {
        const level = Number(effectiveOutline);
        if (Number.isFinite(level) && level >= 0 && level <= 5) return `heading${level + 1}` as SectionRole;
    }

    if (
        !styleId ||
        normalizedName === 'normal' ||
        normalizedName === '正文' ||
        normalizedId === 'normal' ||
        normalizedName === 'bodytext'
    ) {
        return 'body';
    }
    return null;
}

function mergeIndents(paragraph: Record<string, unknown>, indent: RawIndents | undefined, sizePt: number): void {
    if (!indent) return;
    const unit = sizePt > 0 ? sizePt : 12;
    if (indent.firstLinePt !== undefined) {
        paragraph.firstLineIndentChars = Math.round((indent.firstLinePt / unit) * 10) / 10;
    }
    if (indent.hangingPt !== undefined) {
        paragraph.hangingIndentChars = Math.round((indent.hangingPt / unit) * 10) / 10;
    }
    if (indent.leftPt !== undefined) {
        paragraph.leftIndentChars = Math.round((indent.leftPt / unit) * 10) / 10;
    }
    if (indent.rightPt !== undefined) {
        paragraph.rightIndentChars = Math.round((indent.rightPt / unit) * 10) / 10;
    }
}

function applyFormatting(block: BlockSpec, formatting: BlockFormatting): BlockSpec {
    const next: BlockSpec = {
        font: { ...block.font, ...formatting.font },
        paragraph: { ...block.paragraph, ...formatting.paragraph } as BlockSpec['paragraph'],
        styleNames: block.styleNames,
    };
    const paragraphRecord = next.paragraph as unknown as Record<string, unknown>;
    mergeIndents(paragraphRecord, formatting.indent, next.font.sizePt);
    return next;
}

export type DocFormatSource = { base64: string; fileName: string };

function base64ToBytes(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

/** 段落/单元格里的可见文字：w:t 拼接，w:tab / w:br 转成空格 */
function inlineText(node: unknown): string {
    let out = '';
    const visit = (current: unknown) => {
        for (const child of childNodesOf(current)) {
            if (child.nodeType !== 1) continue;
            const name = localName(child);
            if (name === 't') out += (child as XmlElement).textContent ?? '';
            else if (name === 'tab' || name === 'br' || name === 'cr') out += ' ';
            else visit(child);
        }
    };
    visit(node);
    return out.replace(/[\u00a0\s]+/g, ' ').trim();
}

export type DocxPlainText = {
    text: string;
    paragraphs: string[];
    charCount: number;
    truncated: boolean;
};

/**
 * 抽取 Word 文档的纯文字（段落按行、表格按 ` | ` 分列）。
 *
 * 「格式要求文档」里写的是一段段文字要求，交给模型前必须先变成纯文本；
 * 这里保留段落换行与表格列分隔，让模型仍能看懂「要素 / 要求」这类表格。
 */
export async function extractDocxPlainText(
    source: DocFormatSource,
    maxChars = 16000
): Promise<DocxPlainText> {
    if (!/\.docx$/i.test(source.fileName)) {
        throw new Error('格式要求文档需要 .docx 格式（.doc 请先在 Word 里另存为 .docx）');
    }
    const zip = await JSZip.loadAsync(base64ToBytes(source.base64));
    const documentXml = await zip.file('word/document.xml')?.async('string');
    if (!documentXml) throw new Error('Word 文档缺少正文内容');

    const doc = parser.parseFromString(documentXml, 'text/xml');
    const body = descendants(doc, 'body')[0];
    const lines: string[] = [];

    const collectParagraph = (node: unknown) => {
        const text = inlineText(node);
        if (text) lines.push(text);
    };
    const collectTable = (table: unknown) => {
        for (const row of children(table, 'tr')) {
            const cells = children(row, 'tc')
                .map((cell) => children(cell, 'p').map(inlineText).filter(Boolean).join(' '))
                .map((text) => text.replace(/\s+/g, ' ').trim())
                .filter(Boolean);
            if (cells.length) lines.push(cells.join(' | '));
        }
    };

    if (body) {
        for (const node of childNodesOf(body)) {
            if (node.nodeType !== 1) continue;
            const name = localName(node);
            if (name === 'p') collectParagraph(node);
            else if (name === 'tbl') collectTable(node);
        }
    }

    let used = 0;
    const kept: string[] = [];
    let truncated = false;
    for (const line of lines) {
        if (used + line.length > maxChars) {
            truncated = true;
            break;
        }
        kept.push(line);
        used += line.length + 1;
    }

    return {
        text: kept.join('\n'),
        paragraphs: kept,
        charCount: used,
        truncated,
    };
}

export async function parseFormatFromDocx(
    source: DocFormatSource,
    base: DocumentFormatProfile
): Promise<ParsedFormat> {
    if (!/\.docx$/i.test(source.fileName)) {
        throw new Error('请选择 .docx 格式的 Word 文档（.doc 请先另存为 .docx）');
    }
    const bytes = base64ToBytes(source.base64);
    const zip = await JSZip.loadAsync(bytes);
    const stylesXml = await zip.file('word/styles.xml')?.async('string');
    const documentXml = await zip.file('word/document.xml')?.async('string');
    if (!documentXml) throw new Error('Word 文档缺少正文内容');

    const styles = new Map<string, StyleInfo>();
    const styleNameById = new Map<string, string>();
    let defaultFormatting: BlockFormatting = { font: {}, paragraph: {} };

    if (stylesXml) {
        const styleDoc = parser.parseFromString(stylesXml, 'text/xml');
        const defaults = descendants(styleDoc, 'docDefaults')[0];
        if (defaults) {
            const rPrDefault = firstChild(defaults, 'rPrDefault');
            const rPr = firstChild(rPrDefault, 'rPr');
            defaultFormatting = readParagraphFormatting(firstChild(firstChild(defaults, 'pPrDefault'), 'pPr'));
            defaultFormatting.font = { ...defaultFormatting.font, ...readRunFormatting(rPr) };
        }
        for (const styleNode of descendants(styleDoc, 'style')) {
            const type = attr(styleNode, 'type');
            if (type && type !== 'paragraph' && type !== 'character') continue;
            const info = readStyleInfo(styleNode);
            if (!info.id) continue;
            styles.set(info.id, info);
            if (info.name) styleNameById.set(info.id, info.name);
        }
    }

    const profile: DocumentFormatProfile = JSON.parse(JSON.stringify(base)) as DocumentFormatProfile;
    const matched: SectionRole[] = [];

    // ---- 1. 样式级：每个角色套用样式继承链
    for (const role of SECTION_ORDER) {
        const styleId = findStyleId(styles, ROLE_STYLE_CANDIDATES[role]);
        if (!styleId) continue;
        const formatting = flattenStyle(styles, styleId);
        const merged = applyFormatting(
            applyFormatting(profile.sections[role], defaultFormatting),
            formatting
        );
        profile.sections[role] = merged;
        const name = styleNameById.get(styleId);
        if (name) {
            profile.sections[role].styleNames = Array.from(
                new Set([...(profile.sections[role].styleNames ?? []), name])
            );
        }
        matched.push(role);
    }

    // ---- 2. 段落级：用正文里实际使用的直接格式覆盖样式值
    const doc = parser.parseFromString(documentXml, 'text/xml');
    const body = descendants(doc, 'body')[0];
    const paragraphNodes = body ? children(body, 'p') : [];
    const directByRole = new Map<SectionRole, BlockFormatting>();
    const usage = new Map<SectionRole, number>();

    // 样式继承链只算一次：既用于识别角色，也用于判断段落的实际大纲级别
    const flattenCache = new Map<string, BlockFormatting>();
    const flatten = (id: string): BlockFormatting => {
        const cached = flattenCache.get(id);
        if (cached) return cached;
        const value = flattenStyle(styles, id);
        flattenCache.set(id, value);
        return value;
    };
    const styleOutline = (id: string): string => {
        if (!id) return '';
        const level = flatten(id).paragraph.outlineLevel ?? '';
        const match = /^level([1-9])$/.exec(String(level));
        return match ? String(Number(match[1]) - 1) : '';
    };

    for (const paragraph of paragraphNodes) {
        const pPr = firstChild(paragraph, 'pPr');
        const styleId = attr(firstChild(pPr, 'pStyle'), 'val');
        const outline = attr(firstChild(pPr, 'outlineLvl'), 'val');
        const role = classifyParagraph(styleId, outline, styleNameById, styleOutline);
        if (!role) continue;
        usage.set(role, (usage.get(role) ?? 0) + 1);

        const direct = readParagraphFormatting(pPr);
        const firstRun = descendants(paragraph, 'r')[0];
        const runFont = readRunFormatting(firstChild(firstRun, 'rPr'));
        const combined: BlockFormatting = {
            font: { ...direct.font, ...runFont },
            paragraph: direct.paragraph,
            indent: direct.indent,
        };
        const hasDirect =
            Object.keys(combined.font).length > 0 ||
            Object.keys(combined.paragraph).length > 0 ||
            combined.indent !== undefined;
        if (!hasDirect) continue;
        const existing = directByRole.get(role);
        // 同一角色取首个带直接格式的段落作为样本
        if (!existing) directByRole.set(role, combined);
    }

    for (const [role, formatting] of directByRole.entries()) {
        profile.sections[role] = applyFormatting(profile.sections[role], formatting);
        if (!matched.includes(role)) matched.push(role);
    }

    // ---- 3. 页面设置：取文档最后一个 sectPr
    const sectPrs = descendants(doc, 'sectPr');
    const sectPr = sectPrs[sectPrs.length - 1];
    if (sectPr) {
        const pgSz = firstChild(sectPr, 'pgSz');
        const pgMar = firstChild(sectPr, 'pgMar');
        if (pgSz) {
            const orientation = attr(pgSz, 'orient');
            if (orientation === 'landscape') profile.page.orientation = 'landscape';
            const widthCm = twipsToCm(attr(pgSz, 'w'));
            const heightCm = twipsToCm(attr(pgSz, 'h'));
            const recognized = matchPaper(widthCm, heightCm);
            if (recognized) {
                profile.page.paperSize = recognized;
                profile.page.pageWidthCm = null;
                profile.page.pageHeightCm = null;
            } else if (widthCm && heightCm) {
                profile.page.pageWidthCm = widthCm;
                profile.page.pageHeightCm = heightCm;
            }
        }
        if (pgMar) {
            const top = twipsToCm(attr(pgMar, 'top'));
            if (top !== undefined) profile.page.marginTopCm = top;
            const bottom = twipsToCm(attr(pgMar, 'bottom'));
            if (bottom !== undefined) profile.page.marginBottomCm = bottom;
            const left = twipsToCm(attr(pgMar, 'left'));
            if (left !== undefined) profile.page.marginLeftCm = left;
            const right = twipsToCm(attr(pgMar, 'right'));
            if (right !== undefined) profile.page.marginRightCm = right;
            const gutter = twipsToCm(attr(pgMar, 'gutter'));
            if (gutter !== undefined) profile.page.gutterCm = gutter;
            const header = twipsToCm(attr(pgMar, 'header'));
            if (header !== undefined) profile.page.headerDistanceCm = header;
            const footer = twipsToCm(attr(pgMar, 'footer'));
            if (footer !== undefined) profile.page.footerDistanceCm = footer;
        }
    }

    const missing = SECTION_ORDER.filter((role) => !matched.includes(role));
    const usageText = SECTION_ORDER.filter((role) => usage.has(role))
        .map((role) => `${SECTION_META[role].label}×${usage.get(role)}`)
        .join('、');

    const summaryParts = [`共 ${paragraphNodes.length} 段`];
    if (usageText) summaryParts.push(`识别到 ${usageText}`);
    if (missing.length > 0) {
        summaryParts.push(`未找到 ${missing.length} 项（沿用当前模板）`);
    }

    return { profile, matched, missing, summary: summaryParts.join('；') };
}

/** 提取文档段落骨架：只保留索引、样式名、页码、短前缀，不发正文给模型 */
export async function extractStructureSkeleton(source: DocFormatSource): Promise<StructureSkeletonLine[]> {
    if (!/\.docx$/i.test(source.fileName)) {
        throw new Error('结构扫描需要 .docx 格式（.doc 请先在 Word 里另存为 .docx）');
    }
    const zip = await JSZip.loadAsync(base64ToBytes(source.base64));
    const documentXml = await zip.file('word/document.xml')?.async('string');
    if (!documentXml) throw new Error('Word 文档缺少正文内容');

    const doc = parser.parseFromString(documentXml, 'text/xml');
    const body = descendants(doc, 'body')[0];
    if (!body) return [];

    const lines: StructureSkeletonLine[] = [];
    let page = 1;
    let index = 0;

    const collectParagraph = (node: unknown) => {
        index += 1;
        const pPr = firstChild(node, 'pPr');
        const styleId = attr(firstChild(pPr, 'pStyle'), 'val');
        const styleName = styleId ? styleId : '';

        // 文本前缀：只取前 24 字，长段落不泄露内容
        const text = inlineText(node);
        const len = text.length;
        const textPrefix = len <= 24 ? text : `[正文 L${len}]`;

        // 简单页码估算：遇到 w:br w:type="page" 就加 1
        const pageBreaks = descendants(node, 'br').filter((b) => attr(b, 'type') === 'page');
        if (pageBreaks.length > 0) {
            page += pageBreaks.length;
        }

        lines.push({ index, page, style: styleName || undefined, textPrefix, len });
    };

    const collectTable = (table: unknown) => {
        for (const row of children(table, 'tr')) {
            const cells = children(row, 'tc');
            for (const cell of cells) {
                for (const p of children(cell, 'p')) {
                    collectParagraph(p);
                }
            }
        }
    };

    for (const node of childNodesOf(body)) {
        if (node.nodeType !== 1) continue;
        const name = localName(node);
        if (name === 'p') collectParagraph(node);
        else if (name === 'tbl') collectTable(node);
    }

    return lines;
}

const PAPER_TABLE: Array<{ name: NonNullable<DocumentFormatProfile['page']['paperSize']>; w: number; h: number }> = [
    { name: 'A3', w: 29.7, h: 42 },
    { name: 'A4', w: 21, h: 29.7 },
    { name: 'A5', w: 14.8, h: 21 },
    { name: 'B4', w: 25, h: 35.4 },
    { name: 'B5', w: 17.6, h: 25 },
    { name: 'Letter', w: 21.59, h: 27.94 },
    { name: 'Legal', w: 21.59, h: 35.56 },
    { name: 'Tabloid', w: 27.94, h: 43.18 },
];

function matchPaper(widthCm?: number, heightCm?: number): DocumentFormatProfile['page']['paperSize'] | null {
    if (!widthCm || !heightCm) return null;
    const short = Math.min(widthCm, heightCm);
    const long = Math.max(widthCm, heightCm);
    for (const paper of PAPER_TABLE) {
        if (Math.abs(short - paper.w) < 0.35 && Math.abs(long - paper.h) < 0.35) return paper.name;
    }
    return null;
}
