import { SECTION_META, SECTION_ORDER, STRUCTURE_META, STRUCTURE_ORDER, cloneProfile, createStructureSpec } from './presets';
import type {
    Alignment,
    BlockSpec,
    DocumentFormatProfile,
    FontSpec,
    FontUnderline,
    LineSpacingRule,
    PageSpec,
    ParagraphSpec,
    SectionRole,
    StructureRole,
    StructureSection,
    StructureSkeletonLine,
    TableBorderStyle,
    TableSpec,
} from './types';

/**
 * 「格式要求文档」解析：把一份写着排版要求的 Word 文档（文字 + 表格）交给模型，
 * 让它输出结构化参数，再由这里校验后回填进「格式明细」。
 *
 * 模型输出只做「增量」：以当前格式明细为基线，只回填原文写到的字段，
 * 没提到的字段一个都不写，避免把已经确认过的取值重置掉。
 */

type Json = Record<string, unknown>;

export type RequirementPrompt = { system: string; user: string };

export type RequirementAnalysis = {
    profile: DocumentFormatProfile;
    /** 模型真正回填了参数的角色（按排版顺序） */
    roles: SectionRole[];
    /** 相对基线真正发生变化的角色 */
    changedRoles: SectionRole[];
    /** 每个角色被模型回填的字段路径，例如 font.sizePt */
    filled: Partial<Record<SectionRole, string[]>>;
    pageFilled: string[];
    tableFilled: string[];
    /** 指向结构章节格式的字段路径，例如 cover.font.eastAsiaFont */
    structureSpecFilled: string[];
    notes: string[];
    summary: string;
    raw: string;
};

/* ------------------------------------------------------------------ 提示词 */

const SIZE_HINT =
    '初号 42、小初 36、一号 26、小一 24、二号 22、小二 18、三号 16、小三 15、四号 14、小四 12、五号 10.5、小五 9、六号 7.5';

const OUTPUT_SKELETON = `{
  "page": {"paperSize": "A4", "orientation": "portrait", "marginTopCm": 3.7, "marginBottomCm": 3.5, "marginLeftCm": 2.8, "marginRightCm": 2.6},
  "sections": {
    "title": {"font": {"eastAsiaFont": "方正小标宋简体", "sizePt": 22}, "paragraph": {"alignment": "center", "lineSpacingRule": "exact", "lineSpacingPt": 28, "firstLineIndentChars": 0}},
    "heading1": {"font": {"eastAsiaFont": "黑体", "sizePt": 16}, "paragraph": {"lineSpacingRule": "exact", "lineSpacingPt": 28, "firstLineIndentChars": 2}},
    "body": {"font": {"eastAsiaFont": "仿宋_GB2312", "sizePt": 16}, "paragraph": {"alignment": "justify", "lineSpacingRule": "exact", "lineSpacingPt": 28, "firstLineIndentChars": 2}}
  },
  "structures": {
    "cover": {"font": {"eastAsiaFont": "方正小标宋简体", "sizePt": 22}, "paragraph": {"alignment": "center", "lineSpacingRule": "exact", "lineSpacingPt": 36, "firstLineIndentChars": 0}},
    "toc": {"font": {"eastAsiaFont": "宋体", "sizePt": 12}, "paragraph": {"alignment": "left", "lineSpacingRule": "single", "firstLineIndentChars": 0}}
  },
  "table": {"font": {"eastAsiaFont": "宋体", "sizePt": 10.5}, "paragraph": {"alignment": "center"}},
  "notes": ["文档没有提到页眉页脚，沿用模板默认值"],
  "summary": "标题小标宋二号居中，正文仿宋三号，固定行距 28 磅，封面与目录按封面格式独立套用"
}`;

export function buildRequirementPrompt(
    text: string,
    meta: { fileName?: string; truncated?: boolean } = {}
): RequirementPrompt {
    const roleLines = SECTION_ORDER.map(
        (role) => `- ${role}：${SECTION_META[role].label}（${SECTION_META[role].hint}）`
    ).join('\n');

    const structureRoleLines = STRUCTURE_ORDER.map(
        (role) => `- ${role}：${STRUCTURE_META[role].label}（${STRUCTURE_META[role].hint}）`
    ).join('\n');

    const system = [
        '你是中文办公文档的排版规范解析器。用户会给你一份「排版要求」文档的文字内容，你要把里面的要求转换成结构化排版参数 JSON。',
        '',
        '硬性规则：',
        '1. 只输出一个 JSON 对象，不要输出解释、前言、结尾，也不要用 Markdown 代码块包裹。',
        '2. 只输出文档里明确写到、或可以无歧义推断的字段；文档没提到的角色和字段一律省略，绝不臆造。',
        `3. 字号统一用磅（pt）的数字：${SIZE_HINT}。`,
        '4. 行距必须写成 {"lineSpacingRule": 规则, "lineSpacingPt": 数字}：固定值→"exact"（数字为磅），最小值→"atLeast"（磅），1.5 倍→"oneHalf"，单倍→"single"，双倍→"double"，其它倍数→"multiple"（数字为倍数）。',
        '5. 对齐取值：left / center / right / justify / distribute（居中→center，两端对齐→justify，分散对齐→distribute，左对齐或顶格→left）。',
        '6. 首行缩进用 firstLineIndentChars（单位：字符）：「首行缩进 2 字符」→2，「顶格」→0。',
        '7. 字体写 Word 里显示的完整名称：「小标宋」→「方正小标宋简体」，「仿宋」→「仿宋_GB2312」，「楷体」→「楷体_GB2312」；「黑体」「宋体」「微软雅黑」照写；有单独的西文字体时写 asciiFont。',
        '8. 页面写 page：paperSize（A4/A3/A5/B4/B5/Letter）、orientation（portrait/landscape）、marginTopCm/marginBottomCm/marginLeftCm/marginRightCm（厘米）。',
        '9. 表格写 table：可包含 font、paragraph、borderStyle、borderSizePt、borderColor、headerRowShading、headerBold。',
        '10. 另外输出 notes（字符串数组，逐条中文说明你的推断或文档未覆盖的部分）和 summary（一句话总述）。',
        '11. 论文类要求文档常单列「封面」「目录」「摘要」「致谢」「参考文献」「附录」等章节的排版要求，写到 structures 里，键名严格用下面给出的英文键名，结构与 sections 里的角色一致（font / paragraph）。',
        '12. structures 只写该章节自己的字体段落要求，不要写段落范围；正文标题与正文仍写在 sections 里。',
    ].join('\n');

    const user = [
        '可用的角色键（必须严格使用下面这些英文键名）：',
        roleLines,
        '',
        '如果要求文档还单列了论文的结构章节（封面、目录、摘要、致谢、参考文献、附录等），把这些写进 structures，键名用：',
        structureRoleLines,
        '',
        `以下是「${meta.fileName ?? '格式要求文档'}」里的排版要求原文${meta.truncated ? '（内容较长，已截断）' : ''}：`,
        '<<<',
        text,
        '>>>',
        '',
        '请只输出 JSON，参考结构如下（只保留原文提到的部分，未提到的键直接不要出现）：',
        OUTPUT_SKELETON,
    ].join('\n');

    return { system, user };
}

/* -------------------------------------------------------------- 基础取值 */

function isObject(value: unknown): value is Json {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeKey(key: string): string {
    return key.replace(/[\s_\-—]/g, '').toLowerCase();
}

function pick(source: Json, aliases: string[]): unknown {
    for (const alias of aliases) {
        const value = source[alias];
        if (value !== undefined && value !== null && value !== '') return value;
    }
    const wanted = aliases.map(normalizeKey);
    for (const [key, value] of Object.entries(source)) {
        if (value === undefined || value === null || value === '') continue;
        if (wanted.includes(normalizeKey(key))) return value;
    }
    return undefined;
}

function round1(value: number): number {
    return Math.round(value * 10) / 10;
}

function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

function coerceNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string') return undefined;
    const match = value.replace(/[，,]/g, '').match(/-?\d+(?:\.\d+)?/);
    if (!match) return undefined;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : undefined;
}

const CHINESE_SIZES: Array<[string, number]> = [
    ['小初', 36],
    ['小一', 24],
    ['小二', 18],
    ['小三', 15],
    ['小四', 12],
    ['小五', 9],
    ['小六', 6.5],
    ['初号', 42],
    ['一号', 26],
    ['二号', 22],
    ['三号', 16],
    ['四号', 14],
    ['五号', 10.5],
    ['六号', 7.5],
    ['七号', 5.5],
    ['八号', 5],
];

function matchChineseSize(text: string): number | undefined {
    for (const [word, size] of CHINESE_SIZES) {
        if (text.includes(word)) return size;
    }
    return undefined;
}

/** 字号：支持 16 / "16磅" / "三号" / "小三" 等写法 */
function coercePt(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return round1(value);
    if (typeof value !== 'string') return undefined;
    const text = value.trim();
    if (!text) return undefined;
    const sizeWord = matchChineseSize(text);
    const numeric = coerceNumber(text);
    const hasUnit = /磅|pt/i.test(text);
    if (numeric !== undefined && numeric > 0) {
        // 「三号」有时会被模型写成 3，若同时命中中文字号则优先按字号理解
        if (!hasUnit && sizeWord !== undefined && numeric < 20) return sizeWord;
        return round1(numeric);
    }
    return sizeWord;
}

/** 长度：统一换算成厘米 */
function coerceCm(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return round2(value);
    if (typeof value !== 'string') return undefined;
    const text = value.trim();
    const numeric = coerceNumber(text);
    if (numeric === undefined || numeric < 0) return undefined;
    if (/毫米|mm/i.test(text)) return round2(numeric / 10);
    if (/磅|pt/i.test(text)) return round2((numeric / 72) * 2.54);
    if (/英寸|inch/i.test(text)) return round2(numeric * 2.54);
    return round2(numeric);
}

function coerceBool(value: unknown): boolean | undefined {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value !== 'string') return undefined;
    const text = value.trim().toLowerCase();
    if (!text) return undefined;
    if (/^(是|要|需要|有|true|yes|y|1)$/.test(text)) return true;
    if (/^(否|不|不要|不需要|无|false|no|n|0)$/.test(text)) return false;
    if (/不加粗|不需要|不加|无需|不用/.test(text)) return false;
    if (/加粗|粗体|需要|要加/.test(text)) return true;
    return undefined;
}

const COLOR_WORDS: Array<[string, string]> = [
    ['黑', '#000000'],
    ['红', '#FF0000'],
    ['蓝', '#0000FF'],
    ['绿', '#008000'],
    ['灰', '#808080'],
    ['白', '#FFFFFF'],
    ['橙', '#ED7D31'],
];

function coerceColor(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim();
    if (!text) return undefined;
    const hex = text.match(/#?([0-9a-f]{6})/i);
    if (hex) return `#${hex[1].toUpperCase()}`;
    for (const [word, hexValue] of COLOR_WORDS) {
        if (text.includes(word)) return hexValue;
    }
    if (/自动|auto/i.test(text)) return '#000000';
    return undefined;
}

function coerceAlign(value: unknown): Alignment | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim().toLowerCase();
    if (!text) return undefined;
    if (/分散对齐|distribute/.test(text)) return 'distribute';
    if (/两端对齐|justify/.test(text)) return 'justify';
    if (/居中|center|centre/.test(text)) return 'center';
    if (/右|right/.test(text)) return 'right';
    if (/左|left|顶格|靠左/.test(text)) return 'left';
    return undefined;
}

function normalizeLineRule(value: unknown): LineSpacingRule | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim().toLowerCase();
    if (!text) return undefined;
    if (/固定|exact/.test(text)) return 'exact';
    if (/最小|至少|atleast|at.?least/.test(text)) return 'atLeast';
    if (/1\.5|一倍半|onehalf/.test(text)) return 'oneHalf';
    if (/双倍|double/.test(text)) return 'double';
    if (/单倍|single/.test(text)) return 'single';
    if (/倍数|多倍|multiple/.test(text)) return 'multiple';
    return undefined;
}

function numberToLineSpacing(value: number): { rule: LineSpacingRule; point?: number } {
    if (Math.abs(value - 1) < 0.01) return { rule: 'single' };
    if (Math.abs(value - 1.5) < 0.01) return { rule: 'oneHalf' };
    if (Math.abs(value - 2) < 0.01) return { rule: 'double' };
    if (value > 0 && value < 4) return { rule: 'multiple', point: round1(value) };
    if (value >= 4) return { rule: 'exact', point: round1(value) };
    return { rule: 'single' };
}

function parseLineSpacing(source: Json): { rule: LineSpacingRule; point?: number } | undefined {
    const raw = pick(source, ['lineSpacing', 'lineSpacingSpec', '行距', '行间距', '固定行距']);
    let rule = normalizeLineRule(pick(source, ['lineSpacingRule', 'lineRule', '行距规则', '行距类型']));
    let point = coerceNumber(pick(source, ['lineSpacingPt', 'linePt', '行距磅值', '行距值']));

    if (isObject(raw)) {
        rule = normalizeLineRule(pick(raw, ['rule', 'lineSpacingRule', 'type', '类型', '规则'])) ?? rule;
        const inner = coerceNumber(pick(raw, ['point', 'value', 'lineSpacingPt', '磅值', '倍']));
        if (inner !== undefined) point = inner;
    } else if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        return numberToLineSpacing(raw);
    } else if (typeof raw === 'string' && raw.trim()) {
        const text = raw.trim();
        const numeric = coerceNumber(text);
        if (/倍/.test(text) && numeric !== undefined) return numberToLineSpacing(numeric);
        if (/(固定|exact)/i.test(text) && numeric !== undefined) return { rule: 'exact', point: round1(numeric) };
        if (/(最小|至少|atleast)/i.test(text) && numeric !== undefined)
            return { rule: 'atLeast', point: round1(numeric) };
        if (/(磅|pt)/i.test(text) && numeric !== undefined) return { rule: 'exact', point: round1(numeric) };
        if (rule) return numeric !== undefined ? { rule, point: round1(numeric) } : { rule };
    }

    if (!rule) {
        return point !== undefined && point > 0 ? numberToLineSpacing(point) : undefined;
    }
    if (rule === 'exact' || rule === 'atLeast' || rule === 'multiple') {
        return point !== undefined && point > 0 ? { rule, point: round1(point) } : { rule };
    }
    return { rule };
}

const CN_NUM: Record<string, number> = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
};

function chineseNumber(text: string): number | undefined {
    const match = text.match(/[零一二两三四五六七八九十]+/);
    if (!match) return undefined;
    const raw = match[0];
    if (raw === '十') return 10;
    if (raw.startsWith('十')) return 10 + (CN_NUM[raw[1]] ?? 0);
    if (raw.endsWith('十')) return (CN_NUM[raw[0]] ?? 0) * 10;
    if (raw.length === 3 && raw[1] === '十') return (CN_NUM[raw[0]] ?? 0) * 10 + (CN_NUM[raw[2]] ?? 0);
    return CN_NUM[raw[0]];
}

/** 缩进：统一换算成「字符数」 */
function coerceIndentChars(value: unknown, fontSize: number): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) return round1(Math.max(0, value));
    if (typeof value !== 'string') return undefined;
    const text = value.trim();
    if (!text) return undefined;
    if (/顶格|不缩进|无缩进/.test(text)) return 0;
    if (/空?[两二]格/.test(text)) return 2;
    const chars = text.match(/(\d+(?:\.\d+)?)\s*(字符|字)/);
    if (chars) return round1(Number(chars[1]));
    const unit = fontSize > 0 ? fontSize : 12;
    if (/(磅|pt)/i.test(text)) {
        const numeric = coerceNumber(text);
        if (numeric !== undefined) return round1(numeric / unit);
    }
    const cn = chineseNumber(text);
    if (/字符|格/.test(text) && cn !== undefined) return cn;
    const numeric = coerceNumber(text);
    return numeric === undefined ? undefined : round1(Math.max(0, numeric));
}

const UNDERLINE_WORDS: Array<[RegExp, FontUnderline]> = [
    [/双下划线|double/, 'double'],
    [/波浪|wave/, 'wave'],
    [/点划|点线|点下划线|dotted/, 'dotted'],
    [/虚线下划线|dash/, 'dash'],
    [/粗下划线|thick/, 'thick'],
    [/单下划线|下划线|underline/, 'single'],
];

function coerceUnderline(value: unknown): FontUnderline | undefined {
    if (typeof value === 'boolean') return value ? 'single' : 'none';
    if (typeof value !== 'string') return undefined;
    const text = value.trim().toLowerCase();
    if (!text) return undefined;
    if (/^无|不加下划线|none|否/.test(text)) return 'none';
    for (const [pattern, underline] of UNDERLINE_WORDS) {
        if (pattern.test(text)) return underline;
    }
    return undefined;
}

/* -------------------------------------------------------------- 字体/段落 */

const FONT_ALIASES = new Map<string, string>([
    ['小标宋', '方正小标宋简体'],
    ['方正小标宋', '方正小标宋简体'],
    ['方正小标宋体', '方正小标宋简体'],
    ['小标宋简体', '方正小标宋简体'],
    ['仿宋gb2312', '仿宋_GB2312'],
    ['楷体gb2312', '楷体_GB2312'],
    ['楷体gbk', '楷体_GB2312'],
]);

/** 把「小标宋」这类简称换成 Word 里真正的字体名，否则 Word 会静默沿用旧字体 */
function canonicalFontName(name: string): string {
    const trimmed = name.trim().replace(/^["'「]|["'」]$/g, '');
    if (!trimmed) return '';
    const compact = trimmed.replace(/[\s_\-]/g, '').toLowerCase();
    return FONT_ALIASES.get(compact) ?? trimmed;
}

/** 合并结果：值 + 模型真正提供了的字段路径（没提到的字段一律不写进结果） */
type Merged<T> = { value: T; filled: string[] };

function mergeFont(target: FontSpec, source: Json): Merged<FontSpec> {
    const next: FontSpec = { ...target };
    const filled: string[] = [];

    const eastAsia = pick(source, ['eastAsiaFont', 'eastAsia', '中文字体', '中文字体名称', '字体', '字体名称', 'fontName', 'name']);
    if (typeof eastAsia === 'string') {
        const name = canonicalFontName(eastAsia);
        if (name) {
            next.eastAsiaFont = name;
            filled.push('font.eastAsiaFont');
        }
    }
    const ascii = pick(source, ['asciiFont', 'latinFont', '西文字体', '英文字体', '西文字体名称']);
    if (typeof ascii === 'string') {
        const name = canonicalFontName(ascii);
        if (name) {
            next.asciiFont = name;
            filled.push('font.asciiFont');
        }
    }

    const sizePt = coercePt(pick(source, ['sizePt', 'size', 'fontSize', '字号', '磅值', '字号磅值']));
    if (sizePt !== undefined) {
        next.sizePt = Math.min(72, Math.max(5, round1(sizePt)));
        filled.push('font.sizePt');
    }

    const color = coerceColor(pick(source, ['color', 'fontColor', '字体颜色', '颜色']));
    if (color) {
        next.color = color;
        filled.push('font.color');
    }

    const bold = coerceBool(pick(source, ['bold', '加粗', '粗体', '是否加粗']));
    if (bold !== undefined) {
        next.bold = bold;
        filled.push('font.bold');
    }
    const italic = coerceBool(pick(source, ['italic', '斜体', '是否斜体']));
    if (italic !== undefined) {
        next.italic = italic;
        filled.push('font.italic');
    }
    const underline = coerceUnderline(pick(source, ['underline', '下划线']));
    if (underline) {
        next.underline = underline;
        filled.push('font.underline');
    }

    const scale = coerceNumber(pick(source, ['characterScale', '字符缩放', '缩放']));
    if (scale !== undefined && scale >= 20 && scale <= 400) {
        next.characterScale = round1(scale);
        filled.push('font.characterScale');
    }

    const spacing = coerceNumber(pick(source, ['characterSpacingPt', '字符间距', '字间距']));
    if (spacing !== undefined && Math.abs(spacing) <= 20) {
        next.characterSpacingPt = round1(spacing);
        filled.push('font.characterSpacingPt');
    }

    return { value: next, filled };
}

function mergeParagraph(
    target: ParagraphSpec,
    source: Json,
    fontSize: number,
    role: SectionRole | StructureRole
): Merged<ParagraphSpec> {
    const next: ParagraphSpec = { ...target };
    const filled: string[] = [];

    const alignment = coerceAlign(pick(source, ['alignment', 'align', '对齐', '对齐方式', '水平对齐']));
    if (alignment) {
        next.alignment = alignment;
        filled.push('paragraph.alignment');
    }

    const spacing = parseLineSpacing(source);
    if (spacing) {
        next.lineSpacingRule = spacing.rule;
        filled.push('paragraph.lineSpacingRule');
        if (spacing.point !== undefined && spacing.point > 0) {
            next.lineSpacingPt = round1(spacing.point);
            filled.push('paragraph.lineSpacingPt');
        } else if (spacing.rule === 'multiple') {
            // 多倍行距必须带倍数，否则会把原来的磅值当成倍数
            if (target.lineSpacingRule !== 'multiple' || target.lineSpacingPt <= 0) next.lineSpacingPt = 1.25;
            filled.push('paragraph.lineSpacingPt');
        }
        // 固定/最小值缺磅值时保留原值，交给用户在「格式明细」里补；
        // 单倍/1.5 倍/双倍不需要磅值，也不去改原值
    }

    const before = coerceNumber(pick(source, ['spaceBeforePt', 'spaceBefore', '段前', '段前间距']));
    if (before !== undefined) {
        next.spaceBeforePt = Math.max(0, round1(before));
        filled.push('paragraph.spaceBeforePt');
    }
    const after = coerceNumber(pick(source, ['spaceAfterPt', 'spaceAfter', '段后', '段后间距']));
    if (after !== undefined) {
        next.spaceAfterPt = Math.max(0, round1(after));
        filled.push('paragraph.spaceAfterPt');
    }

    const firstLine = coerceIndentChars(pick(source, ['firstLineIndentChars', 'firstLineIndent', '首行缩进']), fontSize);
    if (firstLine !== undefined) {
        next.firstLineIndentChars = firstLine;
        filled.push('paragraph.firstLineIndentChars');
        if (firstLine > 0 && next.hangingIndentChars > 0) next.hangingIndentChars = 0;
    }
    const hanging = coerceIndentChars(pick(source, ['hangingIndentChars', 'hangingIndent', '悬挂缩进']), fontSize);
    if (hanging !== undefined) {
        next.hangingIndentChars = hanging;
        filled.push('paragraph.hangingIndentChars');
        if (hanging > 0 && next.firstLineIndentChars > 0) next.firstLineIndentChars = 0;
    }
    const left = coerceIndentChars(pick(source, ['leftIndentChars', 'leftIndent', '左缩进']), fontSize);
    if (left !== undefined) {
        next.leftIndentChars = left;
        filled.push('paragraph.leftIndentChars');
    }
    const right = coerceIndentChars(pick(source, ['rightIndentChars', 'rightIndent', '右缩进']), fontSize);
    if (right !== undefined) {
        next.rightIndentChars = right;
        filled.push('paragraph.rightIndentChars');
    }

    const keepNext = coerceBool(pick(source, ['keepWithNext', '与下段同页', '标题不孤行']));
    if (keepNext !== undefined) {
        next.keepWithNext = keepNext;
        filled.push('paragraph.keepWithNext');
    }

    // 大纲级别跟角色绑定，模型怎么写都不影响文档结构
    const outlineByRole: Record<string, ParagraphSpec['outlineLevel']> = {
        title: 'level1',
        heading1: 'level1',
        heading2: 'level2',
        heading3: 'level3',
        heading4: 'level4',
        heading5: 'level5',
        heading6: 'level6',
        body: 'bodyText',
    };
    if (outlineByRole[role]) next.outlineLevel = outlineByRole[role];

    return { value: next, filled };
}

function mergeBlock(
    target: BlockSpec,
    raw: Json,
    role: SectionRole | StructureRole
): { block: BlockSpec; filled: string[] } {
    const fontSource = isObject(raw.font)
        ? raw.font
        : isObject(raw['字体'])
          ? (raw['字体'] as Json)
          : raw;
    const paragraphSource = isObject(raw.paragraph)
        ? raw.paragraph
        : isObject(raw['段落'])
          ? (raw['段落'] as Json)
          : raw;

    const font = mergeFont(target.font, fontSource);
    const paragraph = mergeParagraph(target.paragraph, paragraphSource, font.value.sizePt, role);
    const filled = [...font.filled, ...paragraph.filled];
    // 模型对这一项什么都没读出来：一个字段都不动，保留当前已确认的取值
    if (filled.length === 0) return { block: target, filled };
    return { block: { font: font.value, paragraph: paragraph.value, styleNames: target.styleNames }, filled };
}

/* ------------------------------------------------------------ 页面 / 表格 */

const PAPER_ALIASES: Array<[string, PageSpec['paperSize']]> = [
    ['a4', 'A4'],
    ['16开', 'A4'],
    ['a3', 'A3'],
    ['8开', 'A3'],
    ['a5', 'A5'],
    ['32开', 'A5'],
    ['b4', 'B4'],
    ['b5', 'B5'],
    ['letter', 'Letter'],
    ['legal', 'Legal'],
    ['tabloid', 'Tabloid'],
];

function coercePaper(value: unknown): PageSpec['paperSize'] | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim().toLowerCase().replace(/\s/g, '');
    if (!text) return undefined;
    for (const [alias, paper] of PAPER_ALIASES) {
        if (text.includes(alias)) return paper;
    }
    return undefined;
}

function coerceOrientation(value: unknown): PageSpec['orientation'] | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim().toLowerCase();
    if (/横|landscape/.test(text)) return 'landscape';
    if (/纵|竖|portrait/.test(text)) return 'portrait';
    return undefined;
}

function mergePage(target: PageSpec, source: Json): Merged<PageSpec> {
    const next: PageSpec = { ...target };
    const filled: string[] = [];

    const paper = coercePaper(pick(source, ['paperSize', 'paper', '纸张', '纸张大小', '纸张规格']));
    if (paper) {
        next.paperSize = paper;
        next.pageWidthCm = null;
        next.pageHeightCm = null;
        filled.push('paperSize');
    }
    const orientation = coerceOrientation(pick(source, ['orientation', '方向', '纸张方向', '页面方向']));
    if (orientation) {
        next.orientation = orientation;
        filled.push('orientation');
    }

    const margins = pick(source, ['margins', 'margin', '页边距', '边距']);
    const marginSource = isObject(margins) ? margins : source;
    const top = coerceCm(pick(marginSource, ['marginTopCm', 'marginTop', 'top', '上边距', '上页边距', '上']));
    if (top !== undefined) {
        next.marginTopCm = top;
        filled.push('marginTopCm');
    }
    const bottom = coerceCm(pick(marginSource, ['marginBottomCm', 'marginBottom', 'bottom', '下边距', '下页边距', '下']));
    if (bottom !== undefined) {
        next.marginBottomCm = bottom;
        filled.push('marginBottomCm');
    }
    const left = coerceCm(pick(marginSource, ['marginLeftCm', 'marginLeft', 'left', '左边距', '左页边距', '左']));
    if (left !== undefined) {
        next.marginLeftCm = left;
        filled.push('marginLeftCm');
    }
    const right = coerceCm(pick(marginSource, ['marginRightCm', 'marginRight', 'right', '右边距', '右页边距', '右']));
    if (right !== undefined) {
        next.marginRightCm = right;
        filled.push('marginRightCm');
    }

    const gutter = coerceCm(pick(source, ['gutterCm', 'gutter', '装订线']));
    if (gutter !== undefined) {
        next.gutterCm = gutter;
        filled.push('gutterCm');
    }
    const headerDistance = coerceCm(pick(source, ['headerDistanceCm', 'headerDistance', '页眉距边界']));
    if (headerDistance !== undefined) {
        next.headerDistanceCm = headerDistance;
        filled.push('headerDistanceCm');
    }
    const footerDistance = coerceCm(pick(source, ['footerDistanceCm', 'footerDistance', '页脚距边界']));
    if (footerDistance !== undefined) {
        next.footerDistanceCm = footerDistance;
        filled.push('footerDistanceCm');
    }

    const columns = coerceNumber(pick(source, ['columns', 'columnCount', '栏数', '分栏']));
    if (columns !== undefined && columns >= 1 && columns <= 4) {
        next.columns = Math.round(columns);
        filled.push('columns');
    }

    return { value: next, filled };
}

const BORDER_ALIASES: Array<[RegExp, TableBorderStyle]> = [
    [/无框|无边框|none|不要边框/, 'none'],
    [/双线|double/, 'double'],
    [/点线|dotted/, 'dotted'],
    [/虚线|dashed/, 'dashed'],
    [/粗线|thick/, 'thick'],
    [/单实线|实线|single/, 'single'],
];

function coerceBorderStyle(value: unknown): TableBorderStyle | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim().toLowerCase();
    if (!text) return undefined;
    for (const [pattern, style] of BORDER_ALIASES) {
        if (pattern.test(text)) return style;
    }
    return undefined;
}

function mergeTable(target: TableSpec, source: Json): Merged<TableSpec> {
    const next: TableSpec = { ...target };
    const fontSource = isObject(source.font) ? source.font : isObject(source['字体']) ? (source['字体'] as Json) : source;
    const paragraphSource = isObject(source.paragraph)
        ? source.paragraph
        : isObject(source['段落'])
          ? (source['段落'] as Json)
          : source;
    const font = mergeFont(target.font, fontSource);
    const paragraph = mergeParagraph(target.paragraph, paragraphSource, font.value.sizePt, 'body');
    next.font = font.value;
    next.paragraph = paragraph.value;
    const filled: string[] = [...font.filled, ...paragraph.filled];

    const borderStyle = coerceBorderStyle(pick(source, ['borderStyle', 'border', '边框', '边框样式']));
    if (borderStyle) {
        next.borderStyle = borderStyle;
        filled.push('borderStyle');
    }
    const borderSize = coerceNumber(pick(source, ['borderSizePt', 'borderWidth', '边框粗细', '边框宽度']));
    if (borderSize !== undefined && borderSize > 0) {
        next.borderSizePt = round2(Math.min(6, borderSize));
        filled.push('borderSizePt');
    }
    const borderColor = coerceColor(pick(source, ['borderColor', '边框颜色']));
    if (borderColor) {
        next.borderColor = borderColor;
        filled.push('borderColor');
    }

    const inside = coerceBool(pick(source, ['insideBorders', '内部框线', '内边框']));
    if (inside !== undefined) {
        next.insideBorders = inside;
        filled.push('insideBorders');
    }

    const cellShading = coerceColor(pick(source, ['cellShading', '单元格底纹', '底纹']));
    if (cellShading) {
        next.cellShading = cellShading;
        filled.push('cellShading');
    }
    const headerShading = coerceColor(pick(source, ['headerRowShading', '表头底纹', '表头行底纹']));
    if (headerShading) {
        next.headerRowShading = headerShading;
        filled.push('headerRowShading');
    }
    const headerBold = coerceBool(pick(source, ['headerBold', '表头加粗']));
    if (headerBold !== undefined) {
        next.headerBold = headerBold;
        filled.push('headerBold');
    }
    const autofit = coerceBool(pick(source, ['autofit', '自动调整', '自适应']));
    if (autofit !== undefined) {
        next.autofit = autofit;
        filled.push('autofit');
    }

    return { value: next, filled };
}

/* ----------------------------------------------------------------- 角色表 */

const ROLE_ALIASES: Record<string, SectionRole> = (() => {
    const map: Record<string, SectionRole> = {};
    const add = (role: SectionRole, keys: string[]) => {
        for (const key of keys) map[normalizeKey(key)] = role;
    };
    add('title', ['title', 'documentTitle', '标题', '文档标题', '大标题', '文章标题', '主标题', '文标题']);
    ['一', '二', '三', '四', '五', '六'].forEach((cn, index) => {
        const level = index + 1;
        add(`heading${level}` as SectionRole, [
            `heading${level}`,
            `heading ${level}`,
            `h${level}`,
            `标题${level}`,
            `标题${cn}`,
            `${cn}级标题`,
            `第${cn}级标题`,
        ]);
    });
    add('body', ['body', 'normal', 'bodyText', '正文', '正文文本', '普通正文', '正文段落']);
    add('quote', ['quote', 'intenseQuote', '引用', '引文', '明显引用']);
    add('listParagraph', ['listParagraph', 'list', '列表', '列表段落', '项目符号', '项目符号段落']);
    add('caption', ['caption', '题注', '图注', '表注', '图表题注', '图片说明', '图表说明']);
    add('header', ['header', '页眉']);
    add('footer', ['footer', '页脚']);
    add('pageNumber', ['pageNumber', 'pageNo', '页码']);
    return map;
})();

const ROLE_ORDER_INDEX = new Map<SectionRole, number>(SECTION_ORDER.map((role, index) => [role, index]));

function sortRoles(roles: SectionRole[]): SectionRole[] {
    return [...roles].sort(
        (a, b) => (ROLE_ORDER_INDEX.get(a) ?? 99) - (ROLE_ORDER_INDEX.get(b) ?? 99)
    );
}

/* --------------------------------------------------------------- JSON 解析 */

function extractJsonObject(raw: string): string | null {
    const text = raw.replace(/^\uFEFF/, '');
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced ? fenced[1] : text).trim();
    const start = candidate.indexOf('{');
    if (start < 0) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < candidate.length; i += 1) {
        const ch = candidate[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
            depth -= 1;
            if (depth === 0) return candidate.slice(start, i + 1);
        }
    }
    return null;
}

function parseJsonLoose(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        // 模型偶尔会留尾逗号，去掉后重试一次
        return JSON.parse(text.replace(/,\s*([}\]])/g, '$1'));
    }
}

function unwrapPayload(payload: Json): Json {
    const hasKnownKey = ['page', 'sections', 'roles', 'table', 'notes', 'summary', '页面', '表格', '章节'].some(
        (key) => key in payload
    );
    if (hasKnownKey) return payload;
    for (const value of Object.values(payload)) {
        if (isObject(value)) return value;
    }
    return payload;
}

function toStringList(value: unknown): string[] {
    if (typeof value === 'string') {
        const text = value.trim();
        return text ? [text] : [];
    }
    if (!Array.isArray(value)) return [];
    return value
        .map((item) => (typeof item === 'string' ? item.trim() : isObject(item) ? JSON.stringify(item) : String(item)))
        .filter(Boolean);
}

function toMessage(error: unknown): string {
    if (typeof error === 'string') return error;
    if (error instanceof Error) return error.message;
    return String(error);
}

/** 把模型返回的 JSON 增量回填进 base（当前格式明细），得到可用的完整规格 */
export function applyRequirementResponse(rawResponse: string, base: DocumentFormatProfile): RequirementAnalysis {
    const jsonText = extractJsonObject(rawResponse);
    if (!jsonText) {
        throw new Error('模型没有返回 JSON，可能输出被截断或模型不支持结构化输出');
    }
    let parsed: unknown;
    try {
        parsed = parseJsonLoose(jsonText);
    } catch (error) {
        throw new Error(`模型返回的 JSON 无法解析：${toMessage(error)}`);
    }
    if (!isObject(parsed)) throw new Error('模型返回的 JSON 结构不正确');

    const root = unwrapPayload(parsed);
    // 基线是「当前格式明细」：模型没读到的字段保持现有取值，绝不重置成模板默认
    const profile = cloneProfile(base);

    const pageFilled: string[] = [];
    const pageSource = pick(root, ['page', '页面', '页面设置', '纸张设置']);
    if (isObject(pageSource)) {
        const merged = mergePage(profile.page, pageSource);
        profile.page = merged.value;
        pageFilled.push(...merged.filled);
    }

    const tableFilled: string[] = [];
    const tableSource = pick(root, ['table', '表格', '表格设置']);
    if (isObject(tableSource)) {
        const merged = mergeTable(profile.table, tableSource);
        profile.table = merged.value;
        tableFilled.push(...merged.filled);
    }

    const structureSpecFilled: string[] = [];
    const structureSource = pick(root, ['structures', '结构章节', '结构']);
    if (isObject(structureSource)) {
        const structureSpecs: Partial<Record<StructureRole, BlockSpec>> = {
            ...(profile.structureSpecs ?? {}),
        };
        for (const [key, value] of Object.entries(structureSource)) {
            const role = STRUCTURE_ORDER.includes(key as StructureRole)
                ? (key as StructureRole)
                : undefined;
            if (!role || !isObject(value)) continue;
            const target = structureSpecs[role] ?? createStructureSpec(role);
            const merged = mergeBlock(target, value, role);
            if (merged.filled.length > 0) {
                structureSpecs[role] = merged.block;
                structureSpecFilled.push(...merged.filled.map((f) => `${role}.${f}`));
            }
        }
        if (structureSpecFilled.length > 0) {
            profile.structureSpecs = structureSpecs;
        }
    }

    // 要求里写到的结构章节格式要同时反映进已识别的结构范围，否则扫描顺序错乱会导致要求没落地
    if (Array.isArray(profile.structures) && profile.structureSpecs) {
        for (const section of profile.structures) {
            const spec = profile.structureSpecs[section.role];
            if (spec) {
                section.spec = JSON.parse(JSON.stringify(spec)) as BlockSpec;
            }
        }
    }

    const nestedSections = pick(root, ['sections', 'section', 'roles', '章节', '块', '块级格式']);
    const sectionSource: Json = isObject(nestedSections) ? nestedSections : root;

    const roles: SectionRole[] = [];
    const changedRoles: SectionRole[] = [];
    const filled: Partial<Record<SectionRole, string[]>> = {};
    for (const [key, value] of Object.entries(sectionSource)) {
        const role = ROLE_ALIASES[normalizeKey(key)];
        if (!role || !isObject(value)) continue;
        if (['page', 'table', 'notes', 'summary'].includes(normalizeKey(key))) continue;
        const previous = profile.sections[role];
        const merged = mergeBlock(previous, value, role);
        // 这一项什么都没读出来：整项跳过，保留当前取值
        if (merged.filled.length === 0) continue;
        profile.sections[role] = merged.block;
        filled[role] = Array.from(new Set([...(filled[role] ?? []), ...merged.filled]));
        if (!roles.includes(role)) roles.push(role);
        if (JSON.stringify(merged.block) !== JSON.stringify(previous) && !changedRoles.includes(role)) {
            changedRoles.push(role);
        }
    }

    const summaryRaw = pick(root, ['summary', '概述', '总述', '摘要']);
    const notes = toStringList(pick(root, ['notes', 'note', '说明', '备注', '推断说明', '未覆盖项']));

    return {
        profile,
        roles: sortRoles(roles),
        changedRoles: sortRoles(changedRoles),
        filled,
        pageFilled,
        tableFilled,
        structureSpecFilled,
        notes,
        summary: typeof summaryRaw === 'string' ? summaryRaw.trim() : '',
        raw: rawResponse,
    };
}

/* --------------------------------------------------------------- 展示文案 */

const ALIGN_TEXT: Record<Alignment, string> = {
    left: '左对齐',
    center: '居中',
    right: '右对齐',
    justify: '两端对齐',
    distribute: '分散对齐',
};

export function lineSpacingText(paragraph: ParagraphSpec): string {
    const value = paragraph.lineSpacingPt;
    switch (paragraph.lineSpacingRule) {
        case 'single':
            return '单倍行距';
        case 'oneHalf':
            return '1.5 倍行距';
        case 'double':
            return '双倍行距';
        case 'exact':
            return `固定行距 ${value} 磅`;
        case 'atLeast':
            return `最小行距 ${value} 磅`;
        case 'multiple':
            return `${value} 倍行距`;
        default:
            return '';
    }
}

/** 一行说明某个角色的字体与段落，用于「AI 读取结果」的对照列表 */
export function describeBlock(block: BlockSpec): string {
    const fontParts: string[] = [];
    const fontName = block.font.eastAsiaFont || block.font.asciiFont;
    if (fontName) fontParts.push(fontName);
    fontParts.push(`${block.font.sizePt} 磅`);
    if (block.font.bold) fontParts.push('加粗');
    if (block.font.color && block.font.color.toUpperCase() !== '#000000') fontParts.push(block.font.color.toUpperCase());

    const paragraphParts = [lineSpacingText(block.paragraph), ALIGN_TEXT[block.paragraph.alignment]];
    if (block.paragraph.firstLineIndentChars > 0) {
        paragraphParts.push(`首行缩进 ${block.paragraph.firstLineIndentChars} 字符`);
    }
    if (block.paragraph.leftIndentChars > 0) paragraphParts.push(`左缩进 ${block.paragraph.leftIndentChars} 字符`);

    return `${fontParts.join(' ')} · ${paragraphParts.filter(Boolean).join(' · ')}`;
}

export function describePage(page: PageSpec): string {
    const orientation = page.orientation === 'landscape' ? '横向' : '纵向';
    return `${page.paperSize} ${orientation} · 边距 ${page.marginTopCm}/${page.marginBottomCm}/${page.marginLeftCm}/${page.marginRightCm} 厘米`;
}

/** 字段路径 → 明细里的字段名，用于告诉用户「哪些参数是模型回填的」 */
const FIELD_LABELS: Record<string, string> = {
    'font.eastAsiaFont': '中文字体',
    'font.asciiFont': '西文字体',
    'font.sizePt': '字号',
    'font.color': '字体颜色',
    'font.bold': '加粗',
    'font.italic': '倾斜',
    'font.underline': '下划线',
    'font.characterScale': '字符缩放',
    'font.characterSpacingPt': '字符间距',
    'paragraph.alignment': '对齐方式',
    'paragraph.lineSpacingRule': '行距规则',
    'paragraph.lineSpacingPt': '行距值',
    'paragraph.spaceBeforePt': '段前间距',
    'paragraph.spaceAfterPt': '段后间距',
    'paragraph.firstLineIndentChars': '首行缩进',
    'paragraph.hangingIndentChars': '悬挂缩进',
    'paragraph.leftIndentChars': '左缩进',
    'paragraph.rightIndentChars': '右缩进',
    'paragraph.keepWithNext': '与下段同页',
    paperSize: '纸张大小',
    orientation: '纸张方向',
    marginTopCm: '上边距',
    marginBottomCm: '下边距',
    marginLeftCm: '左边距',
    marginRightCm: '右边距',
    gutterCm: '装订线',
    headerDistanceCm: '页眉距离',
    footerDistanceCm: '页脚距离',
    columns: '分栏数',
    borderStyle: '边框样式',
    borderSizePt: '边框粗细',
    borderColor: '边框颜色',
    cellShading: '单元格底纹',
    headerRowShading: '表头底纹',
    headerBold: '表头加粗',
    autofit: '自动调整列宽',
};

/** 把回填的字段路径翻成中文，按字体/段落说明 */
export function describeFilledFields(fields: string[] | undefined): string {
    if (!fields || fields.length === 0) return '';
    return fields.map((field) => FIELD_LABELS[field] ?? field).join('、');
}

/** 结构章节回填的字段路径（cover.font.sizePt）→「封面：字号、目录：中文字体」 */
export function describeStructureSpecFilled(paths: string[] | undefined): string {
    if (!paths || paths.length === 0) return '';
    const byRole = new Map<string, string[]>();
    for (const path of paths) {
        const dot = path.indexOf('.');
        if (dot < 0) continue;
        const role = path.slice(0, dot);
        const field = path.slice(dot + 1);
        byRole.set(role, [...(byRole.get(role) ?? []), field]);
    }
    return Array.from(byRole.entries())
        .map(([role, fields]) => {
            const label = STRUCTURE_META[role as StructureRole]?.label ?? role;
            return `${label}（${describeFilledFields(fields)}）`;
        })
        .join('、');
}

/* ================================================================
   结构章节扫描：隐私优先，只发段落骨架给模型，不发正文
   ================================================================ */

export type StructurePrompt = { system: string; user: string };
export type StructureAnalysis = {
    sections: StructureSection[];
    notes: string[];
    summary: string;
    raw: string;
};

const STRUCTURE_ROLES_LINES = STRUCTURE_ORDER.map(
    (role) => `- ${role}：${STRUCTURE_META[role].label}（${STRUCTURE_META[role].hint}）`
).join('\n');

const STRUCTURE_SKELETON_EXAMPLE = JSON.stringify(
    {
        structures: [
            { role: 'cover', startParaIndex: 1, endParaIndex: 3, pageStart: 1, confidence: 0.95 },
            { role: 'toc', startParaIndex: 4, endParaIndex: 6, pageStart: 2, confidence: 0.9 },
        ],
        notes: ['第 7 段开始为正文'],
        summary: '检测到封面（第 1-3 段）和目录（第 4-6 段）',
    },
    null,
    2
);

export function buildStructurePrompt(lines: StructureSkeletonLine[]): StructurePrompt {
    const system = [
        '你是中文论文结构扫描器。用户会给你一份 Word 文档的全部段落骨架（段落索引、页码、样式名、文本前缀），',
        '你要扫描出其中的结构章节范围：封面、目录、摘要、声明、致谢、参考文献、附录、扉页等。',
        '',
        '隐私规则：你只能看到段落索引、页码、样式名和每段文本的前 24 个字，不能看到正文完整内容。',
        '请仅根据「样式名、位置、长度、关键词」来判断，不要试图还原正文。',
        '',
        '硬性规则：',
        '1. 只输出一个 JSON 对象，不要输出解释、前言、结尾，也不要用 Markdown 代码块包裹。',
        '2. 只输出你高度确定的结构章节；不确定的一律省略，绝不臆造。',
        '3. startParaIndex / endParaIndex 是段落索引（从 1 开始），必须落在输入范围内。',
        '4. 如果某个章节只有一段，start 与 end 相等。',
        '5. 封面通常在第 1 段或前几段，目录通常紧随封面，正文开始后就不再属于封面/目录。',
        '6. 输出 structures 数组，每项包含：role、startParaIndex、endParaIndex、pageStart（如有）、confidence（0~1）。',
        '7. 另外输出 notes（字符串数组）和 summary（一句话总结）。',
        '8. 范围必须连续、不重叠；识别到的范围之外即视为正文，正文不要输出任何结构项。',
        '',
        '封面/目录识别要点：',
        '- 封面是论文首页，通常是「学校名 + 论文题目 + 学院/专业 + 学号姓名 + 指导教师 + 日期」，段落短、多居中、常有空白行。',
        '- 目录以「目录」两字开头，或段落样式名是 TOC 1 / TOC 2 / 目录，行内常带「……页码」的点线与数字。',
        '- 目录之后的第一章（如「第 1 章 绪论」「1 引言」「摘 要」）开始即为正文，不要再把属于正文的段落划进前置章节。',
        '- 前置页面结束处常有分页符或分节符，页码列出现重置也是重要线索。',
    ].join('\n');

    const user = [
        '可用的结构角色键（必须严格使用下面这些英文键名）：',
        STRUCTURE_ROLES_LINES,
        '',
        '以下是文档的全部段落（格式：[段落索引] 页码 样式名 文本前缀）：',
        '<<<',
        lines.map((l) => `[${l.index}] ${l.page ?? '?'} ${l.style ?? 'Normal'} ${l.textPrefix}`).join('\n'),
        '>>>',
        '',
        '请只输出 JSON，参考结构如下：',
        STRUCTURE_SKELETON_EXAMPLE,
    ].join('\n');

    return { system, user };
}

/** 解析模型返回的结构扫描结果，校验后写回 profile.structures */
export function applyStructureResponse(rawResponse: string, base: DocumentFormatProfile): StructureAnalysis {
    const jsonText = extractJsonObject(rawResponse);
    if (!jsonText) {
        throw new Error('模型没有返回 JSON，可能输出被截断或模型不支持结构化输出');
    }
    let parsed: unknown;
    try {
        parsed = parseJsonLoose(jsonText);
    } catch (error) {
        throw new Error(`模型返回的 JSON 无法解析：${toMessage(error)}`);
    }
    if (!isObject(parsed)) throw new Error('模型返回的 JSON 结构不正确');

    const root = unwrapPayload(parsed);
    const profile = cloneProfile(base);

    const rawStructures = pick(root, ['structures', '章节', '结构章节']);
    const sections: StructureSection[] = [];
    if (Array.isArray(rawStructures)) {
        for (const item of rawStructures) {
            if (!isObject(item)) continue;
            const rawRole = item['role'];
            if (typeof rawRole !== 'string' || !STRUCTURE_ORDER.includes(rawRole as StructureRole)) continue;
            const role = rawRole as StructureRole;
            const start = coerceNumber(item['startParaIndex']);
            const end = coerceNumber(item['endParaIndex']);
            if (start === undefined || end === undefined || start < 1 || end < start) continue;
            const confidence = coerceNumber(item['confidence']);
            const itemSpec = isObject(item['spec']) ? (item['spec'] as unknown as BlockSpec) : undefined;
            const section: StructureSection = {
                role: role as StructureRole,
                startParaIndex: start,
                endParaIndex: end,
                matchedBy: 'model',
                ...(item['pageStart'] !== undefined ? { pageStart: coerceNumber(item['pageStart']) ?? undefined } : {}),
                ...(confidence !== undefined ? { confidence: round1(confidence) } : {}),
                // 如果模型没给独立格式，优先沿用要求里已经读好的结构章节格式，
                // 再兜底到该角色的默认格式；封面/目录这样不会被正文格式误伤
                spec:
                    itemSpec ??
                    base.structureSpecs?.[role] ??
                    createStructureSpec(role),
            };
            sections.push(section);
        }
    }

    // 按起始段落排序，并做简单去重（同角色取置信度最高的）
    sections.sort((a, b) => a.startParaIndex - b.startParaIndex || a.endParaIndex - b.endParaIndex);
    const deduped: StructureSection[] = [];
    for (const s of sections) {
        const existing = deduped.find((x) => x.role === s.role && x.startParaIndex === s.startParaIndex);
        if (existing) {
            if ((s.confidence ?? 0) > (existing.confidence ?? 0)) {
                Object.assign(existing, s);
            }
        } else {
            deduped.push({ ...s, spec: s.spec ?? createStructureSpec(s.role) });
        }
    }
    profile.structures = deduped;

    const summaryRaw = pick(root, ['summary', '概述', '总述']);
    const notes = toStringList(pick(root, ['notes', 'note', '说明', '备注', '推断说明', '未覆盖项']));

    return {
        sections: deduped,
        notes,
        summary: typeof summaryRaw === 'string' ? summaryRaw.trim() : '',
        raw: rawResponse,
    };
}

/** 一行说明某个结构章节，用于 UI 回显 */
export function describeStructure(section: StructureSection): string {
    const label = STRUCTURE_META[section.role].label;
    const conf = section.confidence != null ? `（置信度 ${(section.confidence * 100).toFixed(0)}%）` : '';
    const page = section.pageStart != null ? `，第 ${section.pageStart} 页起` : '';
    return `${label}：第 ${section.startParaIndex}-${section.endParaIndex} 段${page}${conf}`;
}
