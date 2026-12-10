import type {
    BlockSpec,
    DocumentFormatProfile,
    FontSpec,
    FormatOptions,
    PageSpec,
    ParagraphSpec,
    SectionRole,
    StructureRole,
    TableSpec,
} from './types';

export function createFont(overrides: Partial<FontSpec> = {}): FontSpec {
    return {
        asciiFont: 'Times New Roman',
        eastAsiaFont: '宋体',
        sizePt: 12,
        color: '#000000',
        bold: false,
        italic: false,
        underline: 'none',
        strikethrough: false,
        doubleStrikethrough: false,
        superscript: false,
        subscript: false,
        allCaps: false,
        smallCaps: false,
        hidden: false,
        highlightColor: '',
        characterScale: 100,
        characterSpacingPt: 0,
        positionPt: 0,
        emphasisMark: 'none',
        ...overrides,
    };
}

export function createParagraph(overrides: Partial<ParagraphSpec> = {}): ParagraphSpec {
    return {
        alignment: 'justify',
        lineSpacingRule: 'single',
        lineSpacingPt: 0,
        spaceBeforePt: 0,
        spaceAfterPt: 0,
        firstLineIndentChars: 2,
        hangingIndentChars: 0,
        leftIndentChars: 0,
        rightIndentChars: 0,
        keepWithNext: false,
        keepTogether: false,
        pageBreakBefore: false,
        widowControl: false,
        outlineLevel: 'bodyText',
        ...overrides,
    };
}

export function createBlock(font: Partial<FontSpec>, paragraph: Partial<ParagraphSpec> = {}): BlockSpec {
    return {
        font: createFont(font),
        paragraph: createParagraph(paragraph),
        styleNames: [],
    };
}

export function createPage(overrides: Partial<PageSpec> = {}): PageSpec {
    return {
        paperSize: 'A4',
        pageWidthCm: null,
        pageHeightCm: null,
        orientation: 'portrait',
        marginTopCm: 3.7,
        marginBottomCm: 3.5,
        marginLeftCm: 2.8,
        marginRightCm: 2.6,
        gutterCm: 0,
        headerDistanceCm: 1.5,
        footerDistanceCm: 1.75,
        columns: 1,
        lineNumbers: false,
        ...overrides,
    };
}

export function createOptions(overrides: Partial<FormatOptions> = {}): FormatOptions {
    return {
        clearDirectFormatting: true,
        inferHeadings: false,
        applyToTables: true,
        applyToHeaderFooter: true,
        applyToStyles: true,
        autoDetectFrontMatter: true,
        ...overrides,
    };
}

export function createTable(overrides: Partial<TableSpec> = {}): TableSpec {
    return {
        font: createFont({ eastAsiaFont: '宋体', sizePt: 10.5 }),
        paragraph: createParagraph({ alignment: 'center', firstLineIndentChars: 0 }),
        borderStyle: 'single',
        borderSizePt: 0.5,
        borderColor: '#000000',
        insideBorders: true,
        cellShading: '',
        headerRowShading: '#F2F2F2',
        headerBold: true,
        autofit: true,
        ...overrides,
    };
}

/** 角色元数据：弹窗里「总」层的标题与说明 */
export const SECTION_META: Record<SectionRole, { label: string; hint: string }> = {
    title: { label: '标题', hint: '文档大标题，通常居中使用二号小标宋' },
    heading1: { label: '一级标题', hint: '对应 Word「标题 1」或大纲级别 1' },
    heading2: { label: '二级标题', hint: '对应 Word「标题 2」或大纲级别 2' },
    heading3: { label: '三级标题', hint: '对应 Word「标题 3」或大纲级别 3' },
    heading4: { label: '四级标题', hint: '对应 Word「标题 4」或大纲级别 4' },
    heading5: { label: '五级标题', hint: '对应 Word「标题 5」或大纲级别 5' },
    heading6: { label: '六级标题', hint: '对应 Word「标题 6」或大纲级别 6' },
    body: { label: '正文', hint: '未命中任何标题样式的段落，对应 Word「正文」' },
    quote: { label: '引用', hint: '对应 Word「引用」「明显引用」' },
    listParagraph: { label: '列表段落', hint: '对应 Word「列表段落」；缩进由项目符号决定，排版不改' },
    caption: { label: '题注', hint: '图表编号说明，对应 Word「题注」' },
    header: { label: '页眉', hint: '每一页顶部区域' },
    footer: { label: '页脚', hint: '每一页底部区域' },
    pageNumber: { label: '页码', hint: '页脚中的 PAGE 域，只应用字体' },
};

/** 结构章节元数据：用于「扫描文档结构」回显 */
export const STRUCTURE_META: Record<StructureRole, { label: string; hint: string }> = {
    cover: { label: '封面', hint: '论文最前面的单页，学校/院系/专题/姓名/日期' },
    toc: { label: '目录', hint: '目录页，列出章节标题和页码' },
    abstract: { label: '摘要', hint: '中文/英文摘要，紧跟目录或封面之后' },
    declaration: { label: '声明', hint: '原创性声明/授权声明，通常在摘要之后' },
    acknowledgement: { label: '致谢', hint: '致谢部分，通常在正文结束、参考文献之前' },
    references: { label: '参考文献', hint: '参考文献列表，每条带 [数字] 编号' },
    appendix: { label: '附录', hint: '附录部分，通常标有 附录 A / 附录 B' },
    titlePage: { label: '扉页', hint: '扉页，通常只有论文标题' },
};

/** 结构章节显示顺序：按论文的物理顺序 */
export const STRUCTURE_ORDER: StructureRole[] = [
    'titlePage',
    'cover',
    'declaration',
    'abstract',
    'toc',
    'references',
    'acknowledgement',
    'appendix',
];

/** 结构章节默认格式：模型未回填时的回退值 */
export function createStructureSpec(role: StructureRole): BlockSpec {    switch (role) {
        case 'cover':
            return createBlock(
                { eastAsiaFont: '方正小标宋简体', sizePt: 22, bold: false },
                { alignment: 'center', lineSpacingRule: 'exact', lineSpacingPt: 36, firstLineIndentChars: 0, spaceAfterPt: 0 }
            );
        case 'toc':
            return createBlock(
                { eastAsiaFont: '宋体', sizePt: 12 },
                { alignment: 'left', lineSpacingRule: 'single', lineSpacingPt: 0, firstLineIndentChars: 0 }
            );
        case 'abstract':
            return createBlock(
                { eastAsiaFont: '仿宋_GB2312', sizePt: 16 },
                { alignment: 'justify', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2 }
            );
        case 'declaration':
            return createBlock(
                { eastAsiaFont: '仿宋_GB2312', sizePt: 16 },
                { alignment: 'justify', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 0 }
            );
        case 'acknowledgement':
            return createBlock(
                { eastAsiaFont: '仿宋_GB2312', sizePt: 16 },
                { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 0 }
            );
        case 'references':
            return createBlock(
                { eastAsiaFont: '宋体', sizePt: 12 },
                { alignment: 'left', lineSpacingRule: 'single', lineSpacingPt: 0, firstLineIndentChars: 0 }
            );
        case 'appendix':
            return createBlock(
                { eastAsiaFont: '黑体', sizePt: 14 },
                { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 24, firstLineIndentChars: 0 }
            );
        case 'titlePage':
            return createBlock(
                { eastAsiaFont: '黑体', sizePt: 22 },
                { alignment: 'center', lineSpacingRule: 'exact', lineSpacingPt: 30, firstLineIndentChars: 0 }
            );
    }
}

/** 显示顺序：总 → 分 */
export const SECTION_ORDER: SectionRole[] = [
    'title',
    'heading1',
    'heading2',
    'heading3',
    'heading4',
    'heading5',
    'heading6',
    'body',
    'quote',
    'listParagraph',
    'caption',
    'header',
    'footer',
    'pageNumber',
];

/** 默认模板：公文标准（GB/T 9704-2012） */
const officialSections: Record<SectionRole, BlockSpec> = {
    title: createBlock(
        { eastAsiaFont: '方正小标宋简体', sizePt: 22, color: '#000000', bold: false },
        { alignment: 'center', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 0, spaceAfterPt: 0, outlineLevel: 'level1' }
    ),
    heading1: createBlock(
        { eastAsiaFont: '黑体', sizePt: 16 },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2, outlineLevel: 'level1' }
    ),
    heading2: createBlock(
        { eastAsiaFont: '楷体_GB2312', sizePt: 16 },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2, outlineLevel: 'level2' }
    ),
    heading3: createBlock(
        { eastAsiaFont: '仿宋_GB2312', sizePt: 16, bold: true },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2, outlineLevel: 'level3' }
    ),
    heading4: createBlock(
        { eastAsiaFont: '仿宋_GB2312', sizePt: 16, bold: true },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2, outlineLevel: 'level4' }
    ),
    heading5: createBlock(
        { eastAsiaFont: '仿宋_GB2312', sizePt: 16 },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2, outlineLevel: 'level5' }
    ),
    heading6: createBlock(
        { eastAsiaFont: '仿宋_GB2312', sizePt: 16 },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2, outlineLevel: 'level6' }
    ),
    body: createBlock(
        { eastAsiaFont: '仿宋_GB2312', sizePt: 16 },
        { alignment: 'justify', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 2, outlineLevel: 'bodyText' }
    ),
    quote: createBlock(
        { eastAsiaFont: '楷体_GB2312', sizePt: 16, color: '#333333' },
        { alignment: 'justify', lineSpacingRule: 'exact', lineSpacingPt: 28, leftIndentChars: 2, rightIndentChars: 2, firstLineIndentChars: 0 }
    ),
    listParagraph: createBlock(
        { eastAsiaFont: '仿宋_GB2312', sizePt: 16 },
        { alignment: 'justify', lineSpacingRule: 'exact', lineSpacingPt: 28, firstLineIndentChars: 0, leftIndentChars: 2 }
    ),
    caption: createBlock(
        { eastAsiaFont: '黑体', sizePt: 10.5 },
        { alignment: 'center', lineSpacingRule: 'single', firstLineIndentChars: 0 }
    ),
    header: createBlock({ eastAsiaFont: '宋体', sizePt: 9, color: '#000000' }, { alignment: 'center', lineSpacingRule: 'single', firstLineIndentChars: 0 }),
    footer: createBlock({ eastAsiaFont: '宋体', sizePt: 9, color: '#000000' }, { alignment: 'center', lineSpacingRule: 'single', firstLineIndentChars: 0 }),
    pageNumber: createBlock({ eastAsiaFont: '宋体', sizePt: 14, color: '#000000' }, { alignment: 'center', lineSpacingRule: 'single', firstLineIndentChars: 0 }),
};

const reportSections: Record<SectionRole, BlockSpec> = {
    ...officialSections,
    title: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 22, color: '#1F2937', bold: true },
        { alignment: 'center', lineSpacingRule: 'oneHalf', firstLineIndentChars: 0, spaceAfterPt: 18 }
    ),
    heading1: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 16, color: '#111827', bold: true },
        { alignment: 'left', lineSpacingRule: 'oneHalf', firstLineIndentChars: 0, spaceBeforePt: 12, spaceAfterPt: 6, outlineLevel: 'level1' }
    ),
    heading2: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 14, color: '#1F2937', bold: true },
        { alignment: 'left', lineSpacingRule: 'oneHalf', firstLineIndentChars: 0, spaceBeforePt: 8, spaceAfterPt: 4, outlineLevel: 'level2' }
    ),
    heading3: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 12, color: '#374151', bold: true },
        { alignment: 'left', lineSpacingRule: 'oneHalf', firstLineIndentChars: 0, spaceBeforePt: 6, outlineLevel: 'level3' }
    ),
    body: createBlock(
        { eastAsiaFont: '宋体', sizePt: 12, color: '#1F2937' },
        { alignment: 'justify', lineSpacingRule: 'oneHalf', spaceAfterPt: 6 }
    ),
    quote: createBlock(
        { eastAsiaFont: '宋体', sizePt: 12, color: '#4B5563', italic: true },
        { alignment: 'justify', lineSpacingRule: 'oneHalf', leftIndentChars: 2, rightIndentChars: 2, firstLineIndentChars: 0, spaceAfterPt: 6 }
    ),
    caption: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 9, color: '#6B7280' },
        { alignment: 'center', lineSpacingRule: 'single', firstLineIndentChars: 0, spaceAfterPt: 6 }
    ),
};

const academicSections: Record<SectionRole, BlockSpec> = {
    ...officialSections,
    title: createBlock(
        { eastAsiaFont: '黑体', sizePt: 18, color: '#000000', bold: true },
        { alignment: 'center', lineSpacingRule: 'exact', lineSpacingPt: 30, firstLineIndentChars: 0, spaceAfterPt: 12 }
    ),
    heading1: createBlock(
        { eastAsiaFont: '黑体', sizePt: 15, bold: true },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 24, firstLineIndentChars: 0, spaceBeforePt: 12, spaceAfterPt: 6, outlineLevel: 'level1' }
    ),
    heading2: createBlock(
        { eastAsiaFont: '黑体', sizePt: 13.5, bold: false },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 22, firstLineIndentChars: 0, spaceBeforePt: 8, outlineLevel: 'level2' }
    ),
    heading3: createBlock(
        { eastAsiaFont: '宋体', sizePt: 12, bold: true },
        { alignment: 'left', lineSpacingRule: 'exact', lineSpacingPt: 20, firstLineIndentChars: 0, outlineLevel: 'level3' }
    ),
    body: createBlock(
        { eastAsiaFont: '宋体', sizePt: 12 },
        { alignment: 'justify', lineSpacingRule: 'exact', lineSpacingPt: 20, firstLineIndentChars: 2 }
    ),
    quote: createBlock(
        { eastAsiaFont: '楷体_GB2312', sizePt: 10.5, color: '#333333' },
        { alignment: 'justify', lineSpacingRule: 'exact', lineSpacingPt: 18, leftIndentChars: 2, rightIndentChars: 2, firstLineIndentChars: 0 }
    ),
};

const businessSections: Record<SectionRole, BlockSpec> = {
    ...reportSections,
    title: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 24, color: '#0F172A', bold: true },
        { alignment: 'center', lineSpacingRule: 'single', firstLineIndentChars: 0, spaceAfterPt: 20 }
    ),
    heading1: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 15, color: '#0F172A', bold: true },
        { alignment: 'left', lineSpacingRule: 'single', firstLineIndentChars: 0, spaceBeforePt: 16, spaceAfterPt: 8, outlineLevel: 'level1' }
    ),
    body: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 11, color: '#334155' },
        { alignment: 'justify', lineSpacingRule: 'oneHalf', firstLineIndentChars: 0, spaceAfterPt: 8 }
    ),
    quote: createBlock(
        { eastAsiaFont: '微软雅黑', sizePt: 11, color: '#64748B', italic: true },
        { alignment: 'justify', lineSpacingRule: 'oneHalf', leftIndentChars: 2, firstLineIndentChars: 0, spaceAfterPt: 8 }
    ),
};

export type PresetKey = 'official' | 'report' | 'academic' | 'business';

export const PRESETS: Array<{ key: PresetKey; label: string; description: string; profile: () => DocumentFormatProfile }> = [
    {
        key: 'official',
        label: '公文标准（GB/T 9704）',
        description: '标题小标宋二号，正文仿宋三号，行距固定值 28 磅',
        profile: () => ({
            page: createPage(),
            sections: officialSections,
            table: createTable(),
            options: createOptions(),
        }),
    },
    {
        key: 'report',
        label: '通用报告',
        description: '微软雅黑标题，宋体正文，1.5 倍行距',
        profile: () => ({
            page: createPage({ marginTopCm: 2.54, marginBottomCm: 2.54, marginLeftCm: 3.17, marginRightCm: 3.17 }),
            sections: reportSections,
            table: createTable(),
            options: createOptions(),
        }),
    },
    {
        key: 'academic',
        label: '学术论文',
        description: '黑体标题，宋体正文，固定行距 20 磅，首行缩进 2 字符',
        profile: () => ({
            page: createPage({ marginTopCm: 2.5, marginBottomCm: 2.5, marginLeftCm: 3, marginRightCm: 2.5 }),
            sections: academicSections,
            table: createTable(),
            options: createOptions(),
        }),
    },
    {
        key: 'business',
        label: '简洁商务',
        description: '无衬线字体，大标题，段后留白，适合方案与汇报',
        profile: () => ({
            page: createPage({ marginTopCm: 2.2, marginBottomCm: 2.2, marginLeftCm: 2.2, marginRightCm: 2.2 }),
            sections: businessSections,
            table: createTable(),
            options: createOptions(),
        }),
    },
];

/** 深拷贝模板，避免弹窗里改一份影响其它地方 */
export function cloneProfile(profile: DocumentFormatProfile): DocumentFormatProfile {
    return JSON.parse(JSON.stringify(profile)) as DocumentFormatProfile;
}

export function presetProfile(key: PresetKey): DocumentFormatProfile {
    const preset = PRESETS.find((item) => item.key === key) ?? PRESETS[0];
    return cloneProfile(preset.profile());
}
