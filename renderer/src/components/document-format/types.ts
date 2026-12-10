/** 「文档排版」的格式模型：字段与 Word（字体/字符间距/段落/页面/表格）一一对应。 */

export type FontUnderline =
    | 'none'
    | 'single'
    | 'words'
    | 'double'
    | 'dotted'
    | 'thick'
    | 'dash'
    | 'wave';

export type EmphasisMark = 'none' | 'dot' | 'comma' | 'circle' | 'underDot';

export type FontSpec = {
    /** 西文字体 */
    asciiFont: string;
    /** 中文字体 */
    eastAsiaFont: string;
    /** 字号（磅），对应 Word 的「字号」 */
    sizePt: number;
    /** 字体颜色 #RRGGBB */
    color: string;
    bold: boolean;
    italic: boolean;
    underline: FontUnderline;
    strikethrough: boolean;
    doubleStrikethrough: boolean;
    superscript: boolean;
    subscript: boolean;
    allCaps: boolean;
    smallCaps: boolean;
    hidden: boolean;
    /** 字符底纹（高亮）颜色，空字符串表示无 */
    highlightColor: string;
    /** 字符缩放 % */
    characterScale: number;
    /** 字符间距（磅，可负） */
    characterSpacingPt: number;
    /** 位置：提升（正）/ 降低（负），单位磅 */
    positionPt: number;
    emphasisMark: EmphasisMark;
};

export type LineSpacingRule =
    | 'single'
    | 'oneHalf'
    | 'double'
    | 'atLeast'
    | 'exact'
    | 'multiple';

export type Alignment = 'left' | 'center' | 'right' | 'justify' | 'distribute';

export type OutlineLevel =
    | 'level1'
    | 'level2'
    | 'level3'
    | 'level4'
    | 'level5'
    | 'level6'
    | 'level7'
    | 'level8'
    | 'level9'
    | 'bodyText';

export type ParagraphSpec = {
    alignment: Alignment;
    lineSpacingRule: LineSpacingRule;
    /** 固定值/最小值时是磅；倍数时是倍数 */
    lineSpacingPt: number;
    spaceBeforePt: number;
    spaceAfterPt: number;
    /** 首行缩进（字符） */
    firstLineIndentChars: number;
    /** 悬挂缩进（字符） */
    hangingIndentChars: number;
    leftIndentChars: number;
    rightIndentChars: number;
    keepWithNext: boolean;
    keepTogether: boolean;
    pageBreakBefore: boolean;
    widowControl: boolean;
    outlineLevel: OutlineLevel;
};

/** 一个「块级」格式：一段可以统一套用的字体 + 段落。 */
export type BlockSpec = {
    font: FontSpec;
    paragraph: ParagraphSpec;
    /** 除内置中英文样式名外，额外匹配的 Word 样式名 */
    styleNames: string[];
};

export type PageSpec = {
    paperSize: 'A3' | 'A4' | 'A5' | 'B4' | 'B5' | 'Letter' | 'Legal' | 'Tabloid';
    /** 自定义宽高（厘米），留空则用 paperSize */
    pageWidthCm: number | null;
    pageHeightCm: number | null;
    orientation: 'portrait' | 'landscape';
    marginTopCm: number;
    marginBottomCm: number;
    marginLeftCm: number;
    marginRightCm: number;
    gutterCm: number;
    headerDistanceCm: number;
    footerDistanceCm: number;
    columns: number;
    lineNumbers: boolean;
};

export type TableBorderStyle =
    | 'single'
    | 'double'
    | 'dotted'
    | 'dashed'
    | 'thick'
    | 'none';

export type TableSpec = {
    font: FontSpec;
    paragraph: ParagraphSpec;
    borderStyle: TableBorderStyle;
    /** 边框粗细（磅） */
    borderSizePt: number;
    borderColor: string;
    insideBorders: boolean;
    /** 单元格底纹，空字符串表示无 */
    cellShading: string;
    /** 表头行底纹 */
    headerRowShading: string;
    headerBold: boolean;
    autofit: boolean;
};

export type SectionRole =
    | 'title'
    | 'heading1'
    | 'heading2'
    | 'heading3'
    | 'heading4'
    | 'heading5'
    | 'heading6'
    | 'body'
    | 'quote'
    | 'listParagraph'
    | 'caption'
    | 'header'
    | 'footer'
    | 'pageNumber';

/** 可由模型识别并单独调格式的论文结构章节 */
export type StructureRole =
    | 'cover'           // 封面
    | 'toc'             // 目录
    | 'abstract'        // 摘要
    | 'declaration'     // 声明
    | 'acknowledgement' // 致谢
    | 'references'      // 参考文献
    | 'appendix'        // 附录
    | 'titlePage';      // 扉页

export interface StructureSection {
    role: StructureRole;
    startParaIndex: number;   // 基于 doc.Paragraphs 的段落索引（从 1 开始）
    endParaIndex: number;
    pageStart?: number;       // 所在起始页码（可选）
    matchedBy: 'model';       // 标记来源
    confidence?: number;      // 0~1
    spec?: BlockSpec;         // 该章节独立格式；缺省时沿用 structureSpecs[role]
}

/** 段落骨架：只包含识别结构所需的极少信息，正文不发给模型 */
export type StructureSkeletonLine = {
    /** 段落索引（从 1 开始） */
    index: number;
    /** 页码（按分页符估算） */
    page?: number;
    /** Word 样式 id / 名称，如 Normal、Heading1、Title */
    style?: string;
    /** 文本前缀（前 24 字）；长段落只标记为 [正文 Lxxx] */
    textPrefix: string;
    /** 段落总字符数 */
    len: number;
};

export type FormatOptions = {
    /** 排版前清除原有直接格式，避免残留的花体/字号 */
    clearDirectFormatting: boolean;
    /** 文档没有使用标题样式时，按「加粗 + 短句 + 居中」猜标题 */
    inferHeadings: boolean;
    applyToTables: boolean;
    applyToHeaderFooter: boolean;
    applyToStyles: boolean;
    /** 未扫描结构时，按「目录」标题等线索自动保护封面与目录，不套正文字体 */
    autoDetectFrontMatter: boolean;
};

export type DocumentFormatProfile = {
    page: PageSpec;
    sections: Record<SectionRole, BlockSpec>;
    table: TableSpec;
    options: FormatOptions;
    /** 模型识别出的结构章节范围，用于单独调格式 */
    structures?: StructureSection[];
    /** 封面、目录等结构章节各自的格式要求；与段落范围分开保存，先读要求后扫描也不会丢 */
    structureSpecs?: Partial<Record<StructureRole, BlockSpec>>;
};

/** 提交给 Rust 排版命令的完整规格 */
export type DocumentFormatRequest = {
    sourcePath: string;
    outputPath: string;
    page: PageSpec;
    sections: Record<SectionRole, BlockSpec>;
    table: TableSpec;
    options: FormatOptions;
    structures?: StructureSection[];
    structureSpecs?: Partial<Record<StructureRole, BlockSpec>>;
};

export type FormatResult = {
    ok: boolean;
    outputPath: string;
    warnings: string[];
    elapsedMs: number;
    applied: {
        paragraphs?: number;
        tables?: number;
        headerFooter?: number;
        page?: boolean;
        roles?: Record<string, number>;
        structures?: number;
    };
};

/** 从参考文档解析出来的结果 */
export type ParsedFormat = {
    profile: DocumentFormatProfile;
    /** 命中的角色，用于提示「已读取」 */
    matched: SectionRole[];
    /** 未在参考文档中找到、沿用默认值的角色 */
    missing: SectionRole[];
    summary: string;
};
