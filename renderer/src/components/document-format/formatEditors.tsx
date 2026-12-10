import React, {useState} from 'react';
import {AutoComplete, ColorPicker, Input, InputNumber, Segmented, Select, Switch} from 'antd';
import type {
    Alignment,
    BlockSpec,
    FontSpec,
    FontUnderline,
    LineSpacingRule,
    OutlineLevel,
    PageSpec,
    ParagraphSpec,
    TableSpec,
} from './types';

export const CN_FONTS = [
    '宋体',
    '仿宋',
    '仿宋_GB2312',
    '楷体',
    '楷体_GB2312',
    '黑体',
    '微软雅黑',
    '方正小标宋简体',
    '方正仿宋简体',
    '方正黑体简体',
    '华文中宋',
    '华文楷体',
    '等线',
    '新宋体',
    '思源宋体',
    '思源黑体',
];

export const EN_FONTS = [
    'Times New Roman',
    'Arial',
    'Calibri',
    'Cambria',
    'Georgia',
    'Verdana',
    'Consolas',
    'Segoe UI',
    'Tahoma',
];

const SIZE_PRESETS = [
    {label: '初号 42', value: 42},
    {label: '小初 36', value: 36},
    {label: '一号 26', value: 26},
    {label: '小一 24', value: 24},
    {label: '二号 22', value: 22},
    {label: '小二 18', value: 18},
    {label: '三号 16', value: 16},
    {label: '小三 15', value: 15},
    {label: '四号 14', value: 14},
    {label: '小四 12', value: 12},
    {label: '五号 10.5', value: 10.5},
    {label: '小五 9', value: 9},
];

const ALIGNMENT_OPTIONS: Array<{value: Alignment; label: string}> = [
    {value: 'left', label: '左对齐'},
    {value: 'center', label: '居中'},
    {value: 'right', label: '右对齐'},
    {value: 'justify', label: '两端对齐'},
    {value: 'distribute', label: '分散对齐'},
];

const LINE_SPACING_OPTIONS: Array<{value: LineSpacingRule; label: string}> = [
    {value: 'single', label: '单倍行距'},
    {value: 'oneHalf', label: '1.5 倍行距'},
    {value: 'double', label: '2 倍行距'},
    {value: 'atLeast', label: '最小值'},
    {value: 'exact', label: '固定值'},
    {value: 'multiple', label: '多倍行距'},
];

const OUTLINE_OPTIONS: Array<{value: OutlineLevel; label: string}> = [
    {value: 'bodyText', label: '正文文本'},
    {value: 'level1', label: '1 级'},
    {value: 'level2', label: '2 级'},
    {value: 'level3', label: '3 级'},
    {value: 'level4', label: '4 级'},
    {value: 'level5', label: '5 级'},
    {value: 'level6', label: '6 级'},
    {value: 'level7', label: '7 级'},
    {value: 'level8', label: '8 级'},
    {value: 'level9', label: '9 级'},
];

const UNDERLINE_OPTIONS: Array<{value: FontUnderline; label: string}> = [
    {value: 'none', label: '无'},
    {value: 'single', label: '单线'},
    {value: 'double', label: '双线'},
    {value: 'dotted', label: '点线'},
    {value: 'dash', label: '虚线'},
    {value: 'thick', label: '粗线'},
    {value: 'wave', label: '波浪线'},
    {value: 'words', label: '只给字加下划线'},
];

const EMPHASIS_OPTIONS = [
    {value: 'none', label: '无'},
    {value: 'dot', label: '着重号 ·'},
    {value: 'comma', label: '逗号着重号'},
    {value: 'circle', label: '圆圈着重号'},
    {value: 'underDot', label: '下着重号'},
];

const ALIGNMENT_LABEL: Record<Alignment, string> = {
    left: '左对齐',
    center: '居中',
    right: '右对齐',
    justify: '两端对齐',
    distribute: '分散对齐',
};

const LINE_SPACING_LABEL: Record<LineSpacingRule, string> = {
    single: '单倍',
    oneHalf: '1.5 倍',
    double: '2 倍',
    atLeast: '最小值',
    exact: '固定值',
    multiple: '多倍',
};

export function Field({
    label,
    children,
    wide,
}: {
    label: string;
    children: React.ReactNode;
    wide?: boolean;
}) {
    return (
        <div className={wide ? 'doc-format__field doc-format__field--wide' : 'doc-format__field'}>
            <span className="doc-format__field-label">{label}</span>
            {children}
        </div>
    );
}

export function Toggle({
    label,
    checked,
    onChange,
}: {
    label: string;
    checked: boolean;
    onChange: (value: boolean) => void;
}) {
    return (
        <span className={checked ? 'doc-format__toggle doc-format__toggle--on' : 'doc-format__toggle'}>
            <Switch size="small" checked={checked} onChange={onChange} />
            {label}
        </span>
    );
}

function FontPicker({
    value,
    options,
    onChange,
}: {
    value: string;
    options: string[];
    onChange: (value: string) => void;
}) {
    return (
        <AutoComplete
            value={value}
            options={options.map((font) => ({value: font, label: font}))}
            onChange={(next) => onChange(next ?? '')}
            filterOption={(input, option) =>
                String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())
            }
            placeholder="字体名"
        />
    );
}

function ColorField({
    value,
    allowClear,
    onChange,
}: {
    value: string;
    allowClear?: boolean;
    onChange: (value: string) => void;
}) {
    return (
        <div className="doc-format__color">
            <ColorPicker
                value={value || undefined}
                size="small"
                disabledAlpha
                allowClear={allowClear}
                onChangeComplete={(color) => onChange(color.toHexString().slice(0, 7).toUpperCase())}
                onClear={() => onChange('')}
            />
            <span className="doc-format__color-text">{value ? value.toUpperCase() : '未设置'}</span>
        </div>
    );
}

export function fontSummary(font: FontSpec): React.ReactNode {
    return (
        <span className="doc-format__summary">
            <span className="doc-format__chip">{font.eastAsiaFont}</span>
            <span className="doc-format__chip">{font.sizePt} 磅</span>
            <span className="doc-format__chip">
                <i className="doc-format__swatch" style={{background: font.color || '#000000'}} />
                {font.color || '自动'}
            </span>
            {font.bold && <span className="doc-format__chip">加粗</span>}
            {font.italic && <span className="doc-format__chip">倾斜</span>}
            {font.underline !== 'none' && <span className="doc-format__chip">下划线</span>}
        </span>
    );
}

export function paragraphSummary(paragraph: ParagraphSpec): React.ReactNode {
    const spacing =
        paragraph.lineSpacingRule === 'exact' || paragraph.lineSpacingRule === 'atLeast'
            ? `${LINE_SPACING_LABEL[paragraph.lineSpacingRule]} ${paragraph.lineSpacingPt} 磅`
            : paragraph.lineSpacingRule === 'multiple'
              ? `${paragraph.lineSpacingPt} 倍行距`
              : LINE_SPACING_LABEL[paragraph.lineSpacingRule];
    return (
        <span className="doc-format__summary">
            <span className="doc-format__chip">{ALIGNMENT_LABEL[paragraph.alignment]}</span>
            <span className="doc-format__chip">{spacing}</span>
            {paragraph.firstLineIndentChars > 0 && (
                <span className="doc-format__chip">首行缩进 {paragraph.firstLineIndentChars} 字符</span>
            )}
        </span>
    );
}

function FontFields({
    font,
    onChange,
}: {
    font: FontSpec;
    onChange: (patch: Partial<FontSpec>) => void;
}) {
    return (
        <>
            <div className="doc-format__grid">
                <Field label="中文字体">
                    <FontPicker value={font.eastAsiaFont} options={CN_FONTS} onChange={(v) => onChange({eastAsiaFont: v})} />
                </Field>
                <Field label="西文字体">
                    <FontPicker value={font.asciiFont} options={EN_FONTS} onChange={(v) => onChange({asciiFont: v})} />
                </Field>
                <Field label="字号（磅）">
                    <div style={{display: 'flex', gap: 6}}>
                        <InputNumber
                            min={1}
                            max={200}
                            step={0.5}
                            value={font.sizePt}
                            onChange={(v) => onChange({sizePt: Number(v) || 12})}
                            style={{flex: 1}}
                        />
                        <Select
                            style={{width: 110}}
                            placeholder="按名称选"
                            value={undefined}
                            options={SIZE_PRESETS}
                            onChange={(v) => onChange({sizePt: Number(v)})}
                        />
                    </div>
                </Field>
                <Field label="字体颜色">
                    <ColorField value={font.color} onChange={(v) => onChange({color: v || '#000000'})} />
                </Field>
                <Field label="下划线">
                    <Select
                        value={font.underline}
                        options={UNDERLINE_OPTIONS}
                        onChange={(v) => onChange({underline: v as FontUnderline})}
                    />
                </Field>
                <Field label="着重号">
                    <Select
                        value={font.emphasisMark}
                        options={EMPHASIS_OPTIONS}
                        onChange={(v) => onChange({emphasisMark: v as FontSpec['emphasisMark']})}
                    />
                </Field>
                <Field label="字符缩放（%）">
                    <InputNumber
                        min={1}
                        max={300}
                        step={5}
                        value={font.characterScale}
                        onChange={(v) => onChange({characterScale: Number(v) || 100})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="字符间距（磅）">
                    <InputNumber
                        min={-10}
                        max={20}
                        step={0.5}
                        value={font.characterSpacingPt}
                        onChange={(v) => onChange({characterSpacingPt: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="位置提升/降低（磅）">
                    <InputNumber
                        min={-20}
                        max={20}
                        step={0.5}
                        value={font.positionPt}
                        onChange={(v) => onChange({positionPt: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="字符底纹">
                    <ColorField
                        value={font.highlightColor}
                        allowClear
                        onChange={(v) => onChange({highlightColor: v})}
                    />
                </Field>
            </div>
            <div className="doc-format__toggles" style={{marginTop: 12}}>
                <Toggle label="加粗" checked={font.bold} onChange={(v) => onChange({bold: v})} />
                <Toggle label="倾斜" checked={font.italic} onChange={(v) => onChange({italic: v})} />
                <Toggle label="删除线" checked={font.strikethrough} onChange={(v) => onChange({strikethrough: v})} />
                <Toggle
                    label="双删除线"
                    checked={font.doubleStrikethrough}
                    onChange={(v) => onChange({doubleStrikethrough: v})}
                />
                <Toggle label="上标" checked={font.superscript} onChange={(v) => onChange({superscript: v, subscript: false})} />
                <Toggle label="下标" checked={font.subscript} onChange={(v) => onChange({subscript: v, superscript: false})} />
                <Toggle label="全部大写" checked={font.allCaps} onChange={(v) => onChange({allCaps: v})} />
                <Toggle label="小型大写" checked={font.smallCaps} onChange={(v) => onChange({smallCaps: v})} />
                <Toggle label="隐藏文字" checked={font.hidden} onChange={(v) => onChange({hidden: v})} />
            </div>
        </>
    );
}

function ParagraphFields({
    paragraph,
    onChange,
}: {
    paragraph: ParagraphSpec;
    onChange: (patch: Partial<ParagraphSpec>) => void;
}) {
    const valueDisabled = ['single', 'oneHalf', 'double'].includes(paragraph.lineSpacingRule);
    return (
        <>
            <div className="doc-format__grid">
                <Field label="对齐方式">
                    <Select
                        value={paragraph.alignment}
                        options={ALIGNMENT_OPTIONS}
                        onChange={(v) => onChange({alignment: v as Alignment})}
                    />
                </Field>
                <Field label="行距规则">
                    <Select
                        value={paragraph.lineSpacingRule}
                        options={LINE_SPACING_OPTIONS}
                        onChange={(v) => onChange({lineSpacingRule: v as LineSpacingRule})}
                    />
                </Field>
                <Field
                    label={
                        paragraph.lineSpacingRule === 'multiple'
                            ? '行距倍数'
                            : paragraph.lineSpacingRule === 'exact' || paragraph.lineSpacingRule === 'atLeast'
                              ? '行距值（磅）'
                              : '行距值（自动）'
                    }
                >
                    <InputNumber
                        min={0}
                        max={200}
                        step={0.5}
                        disabled={valueDisabled}
                        value={paragraph.lineSpacingPt}
                        onChange={(v) => onChange({lineSpacingPt: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="大纲级别">
                    <Select
                        value={paragraph.outlineLevel}
                        options={OUTLINE_OPTIONS}
                        onChange={(v) => onChange({outlineLevel: v as OutlineLevel})}
                    />
                </Field>
                <Field label="段前间距（磅）">
                    <InputNumber
                        min={0}
                        max={200}
                        step={0.5}
                        value={paragraph.spaceBeforePt}
                        onChange={(v) => onChange({spaceBeforePt: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="段后间距（磅）">
                    <InputNumber
                        min={0}
                        max={200}
                        step={0.5}
                        value={paragraph.spaceAfterPt}
                        onChange={(v) => onChange({spaceAfterPt: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="首行缩进（字符）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.5}
                        value={paragraph.firstLineIndentChars}
                        onChange={(v) => onChange({firstLineIndentChars: Number(v) || 0, hangingIndentChars: 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="悬挂缩进（字符）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.5}
                        value={paragraph.hangingIndentChars}
                        onChange={(v) => onChange({hangingIndentChars: Number(v) || 0, firstLineIndentChars: 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="左缩进（字符）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.5}
                        value={paragraph.leftIndentChars}
                        onChange={(v) => onChange({leftIndentChars: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="右缩进（字符）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.5}
                        value={paragraph.rightIndentChars}
                        onChange={(v) => onChange({rightIndentChars: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
            </div>
            <div className="doc-format__toggles" style={{marginTop: 12}}>
                <Toggle label="与下段同页" checked={paragraph.keepWithNext} onChange={(v) => onChange({keepWithNext: v})} />
                <Toggle label="段中不分页" checked={paragraph.keepTogether} onChange={(v) => onChange({keepTogether: v})} />
                <Toggle label="段前分页" checked={paragraph.pageBreakBefore} onChange={(v) => onChange({pageBreakBefore: v})} />
                <Toggle label="孤行控制" checked={paragraph.widowControl} onChange={(v) => onChange({widowControl: v})} />
            </div>
        </>
    );
}

export function BlockEditor({
    block,
    onChange,
    allowStyleNames = true,
}: {
    block: BlockSpec;
    onChange: (next: BlockSpec) => void;
    allowStyleNames?: boolean;
}) {
    const [tab, setTab] = useState<'font' | 'paragraph' | 'style'>('font');
    const setFont = (patch: Partial<FontSpec>) => onChange({...block, font: {...block.font, ...patch}});
    const setParagraph = (patch: Partial<ParagraphSpec>) =>
        onChange({...block, paragraph: {...block.paragraph, ...patch}});

    return (
        <div>
            <Segmented
                size="small"
                value={tab}
                onChange={(value) => setTab(value as typeof tab)}
                options={[
                    {label: '字体', value: 'font'},
                    {label: '段落', value: 'paragraph'},
                    ...(allowStyleNames ? [{label: '样式匹配', value: 'style'}] : []),
                ]}
                style={{marginBottom: 14}}
            />
            {tab === 'font' && <FontFields font={block.font} onChange={setFont} />}
            {tab === 'paragraph' && (
                <ParagraphFields paragraph={block.paragraph} onChange={setParagraph} />
            )}
            {tab === 'style' && (
                <Field label="额外匹配的 Word 样式名（用逗号分隔）" wide>
                    <Input
                        value={(block.styleNames ?? []).join(', ')}
                        placeholder="例如：公文一级标题, 自定义标题"
                        onChange={(event) =>
                            onChange({
                                ...block,
                                styleNames: event.target.value
                                    .split(/[,，;；]/)
                                    .map((item) => item.trim())
                                    .filter(Boolean),
                            })
                        }
                    />
                </Field>
            )}
        </div>
    );
}

export function PageEditor({
    page,
    onChange,
}: {
    page: PageSpec;
    onChange: (patch: Partial<PageSpec>) => void;
}) {
    const custom = page.pageWidthCm !== null && page.pageHeightCm !== null;
    return (
        <>
            <div className="doc-format__grid doc-format__grid--three">
                <Field label="纸张大小">
                    <Select
                        value={page.paperSize}
                        options={['A3', 'A4', 'A5', 'B4', 'B5', 'Letter', 'Legal', 'Tabloid'].map((size) => ({
                            value: size,
                            label: size,
                        }))}
                        onChange={(v) => onChange({paperSize: v as PageSpec['paperSize']})}
                    />
                </Field>
                <Field label="纸张方向">
                    <Segmented
                        block
                        value={page.orientation}
                        onChange={(v) => onChange({orientation: v as PageSpec['orientation']})}
                        options={[
                            {label: '纵向', value: 'portrait'},
                            {label: '横向', value: 'landscape'},
                        ]}
                    />
                </Field>
                <Field label="分栏数">
                    <InputNumber
                        min={1}
                        max={4}
                        value={page.columns}
                        onChange={(v) => onChange({columns: Number(v) || 1})}
                        style={{width: '100%'}}
                    />
                </Field>
            </div>

            <div className="doc-format__margins" style={{marginTop: 12}}>
                <Field label="上边距（厘米）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.1}
                        value={page.marginTopCm}
                        onChange={(v) => onChange({marginTopCm: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="下边距（厘米）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.1}
                        value={page.marginBottomCm}
                        onChange={(v) => onChange({marginBottomCm: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="左边距（厘米）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.1}
                        value={page.marginLeftCm}
                        onChange={(v) => onChange({marginLeftCm: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="右边距（厘米）">
                    <InputNumber
                        min={0}
                        max={20}
                        step={0.1}
                        value={page.marginRightCm}
                        onChange={(v) => onChange({marginRightCm: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
            </div>

            <div className="doc-format__grid doc-format__grid--three" style={{marginTop: 12}}>
                <Field label="装订线（厘米）">
                    <InputNumber
                        min={0}
                        max={10}
                        step={0.1}
                        value={page.gutterCm}
                        onChange={(v) => onChange({gutterCm: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="页眉距离（厘米）">
                    <InputNumber
                        min={0}
                        max={10}
                        step={0.1}
                        value={page.headerDistanceCm}
                        onChange={(v) => onChange({headerDistanceCm: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="页脚距离（厘米）">
                    <InputNumber
                        min={0}
                        max={10}
                        step={0.1}
                        value={page.footerDistanceCm}
                        onChange={(v) => onChange({footerDistanceCm: Number(v) || 0})}
                        style={{width: '100%'}}
                    />
                </Field>
            </div>

            <div className="doc-format__toggles" style={{marginTop: 12}}>
                <Toggle
                    label="自定义纸张宽高"
                    checked={custom}
                    onChange={(v) =>
                        onChange(
                            v
                                ? {pageWidthCm: 21, pageHeightCm: 29.7}
                                : {pageWidthCm: null, pageHeightCm: null}
                        )
                    }
                />
                <Toggle label="显示行号" checked={page.lineNumbers} onChange={(v) => onChange({lineNumbers: v})} />
            </div>

            {custom && (
                <div className="doc-format__grid" style={{marginTop: 12}}>
                    <Field label="纸张宽度（厘米）">
                        <InputNumber
                            min={5}
                            max={100}
                            step={0.1}
                            value={page.pageWidthCm ?? undefined}
                            onChange={(v) => onChange({pageWidthCm: Number(v) || null})}
                            style={{width: '100%'}}
                        />
                    </Field>
                    <Field label="纸张高度（厘米）">
                        <InputNumber
                            min={5}
                            max={100}
                            step={0.1}
                            value={page.pageHeightCm ?? undefined}
                            onChange={(v) => onChange({pageHeightCm: Number(v) || null})}
                            style={{width: '100%'}}
                        />
                    </Field>
                </div>
            )}
        </>
    );
}

export function TableBorderEditor({
    table,
    onChange,
}: {
    table: TableSpec;
    onChange: (patch: Partial<TableSpec>) => void;
}) {
    return (
        <>
            <div className="doc-format__grid doc-format__grid--three">
                <Field label="边框样式">
                    <Select
                        value={table.borderStyle}
                        options={[
                            {value: 'single', label: '单实线'},
                            {value: 'double', label: '双线'},
                            {value: 'dotted', label: '点线'},
                            {value: 'dashed', label: '虚线'},
                            {value: 'thick', label: '粗实线'},
                            {value: 'none', label: '无边框'},
                        ]}
                        onChange={(v) => onChange({borderStyle: v as TableSpec['borderStyle']})}
                    />
                </Field>
                <Field label="边框粗细（磅）">
                    <InputNumber
                        min={0}
                        max={6}
                        step={0.25}
                        value={table.borderSizePt}
                        onChange={(v) => onChange({borderSizePt: Number(v) || 0.5})}
                        style={{width: '100%'}}
                    />
                </Field>
                <Field label="边框颜色">
                    <ColorField value={table.borderColor} onChange={(v) => onChange({borderColor: v || '#000000'})} />
                </Field>
                <Field label="单元格底纹">
                    <ColorField
                        value={table.cellShading}
                        allowClear
                        onChange={(v) => onChange({cellShading: v})}
                    />
                </Field>
                <Field label="表头行底纹">
                    <ColorField
                        value={table.headerRowShading}
                        allowClear
                        onChange={(v) => onChange({headerRowShading: v})}
                    />
                </Field>
            </div>
            <div className="doc-format__toggles" style={{marginTop: 12}}>
                <Toggle label="内边框线" checked={table.insideBorders} onChange={(v) => onChange({insideBorders: v})} />
                <Toggle label="表头加粗" checked={table.headerBold} onChange={(v) => onChange({headerBold: v})} />
                <Toggle label="根据内容自动调整列宽" checked={table.autofit} onChange={(v) => onChange({autofit: v})} />
            </div>
        </>
    );
}
