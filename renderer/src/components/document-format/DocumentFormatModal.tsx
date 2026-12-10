import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Alert, Button, Collapse, ConfigProvider, Input, Modal, Select, Space, Tag, message} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import {
    CheckCircleFilled,
    ClockCircleOutlined,
    FileWordOutlined,
    FolderOpenOutlined,
    ImportOutlined,
    LoadingOutlined,
    ReloadOutlined,
    RobotOutlined,
    ThunderboltOutlined,
} from '@ant-design/icons';
import {desktopApi} from '../../platform/desktopApi';
import {PRESETS, SECTION_META, SECTION_ORDER, STRUCTURE_META, STRUCTURE_ORDER, createStructureSpec, presetProfile, type PresetKey} from './presets';
import {extractDocxPlainText, extractStructureSkeleton, parseFormatFromDocx} from './formatProfile';
import {
    applyRequirementResponse,
    applyStructureResponse,
    buildRequirementPrompt,
    buildStructurePrompt,
    describeBlock,
    describeFilledFields,
    describeStructure,
    describeStructureSpecFilled,
    type RequirementAnalysis,
    type StructureAnalysis,
} from './requirements';
import {BlockEditor, PageEditor, TableBorderEditor, fontSummary, paragraphSummary} from './formatEditors';
import type {
    DocumentFormatProfile,
    DocumentFormatRequest,
    FormatResult,
    SectionRole,
    StructureRole,
    StructureSection,
    BlockSpec,
} from './types';
import '../../css/DocumentFormat.css';

type Props = {
    open: boolean;
    onClose: () => void;
};

type RequirementStage = 'idle' | 'extract' | 'think' | 'apply' | 'done' | 'error';

type SourceInfo = {
    mode: 'llm' | 'template';
    fileName: string;
    summary: string;
    /** 真正被套用的角色 */
    roles: SectionRole[];
    /** 没有提到、保持原值的角色 */
    missing: SectionRole[];
    /** 套用后的结果；before 有值时说明这一项相对基线发生了变化 */
    changes: Array<{role: SectionRole; text: string; before?: string; filled?: string[]}>;
    /** 页面 / 表格被回填的字段 */
    pageFilled: string[];
    tableFilled: string[];
    /** 封面/目录等结构章节被回填的字段 */
    structureFilled: string[];
    notes: string[];
    model?: string;
    elapsedMs: number;
    raw?: string;
};

const ASPECT_LABEL: Record<DocumentFormatProfile['page']['orientation'], string> = {
    portrait: '纵向',
    landscape: '横向',
};

function dirname(filePath: string): string {
    const index = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
    return index > 0 ? filePath.slice(0, index) : '';
}

function baseName(fileName: string): string {
    return fileName.replace(/\.[^.]+$/, '');
}

function joinPath(dir: string, name: string): string {
    if (!dir) return name;
    const separator = dir.includes('\\') ? '\\' : '/';
    return `${dir.replace(/[\\/]+$/, '')}${separator}${name}`;
}

function ensureDocxSuffix(name: string): string {
    if (!name) return name;
    if (/\.(docx?|pdf)$/i.test(name)) return name;
    return `${name}.docx`;
}

function toMessage(error: unknown): string {
    if (typeof error === 'string') return error;
    if (error instanceof Error) return error.message;
    return String(error);
}

/** 剔除明显不是「排版要求」的噪声行（参考文献条目、规范编号等），把输入压到模型能快速消化的长度，提高返回速度。 */
function trimRequirementText(text: string, limit = 5000): { text: string; dropped: number } {
    const lines = text.split(/\r?\n/);
    const kept: string[] = [];
    let dropped = 0;
    for (const line of lines) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;
        const looksLikeRef =
            /^\[?\d+[\].、．]\s/.test(trimmedLine) &&
            /\[(?:D|J|M|S|R|C|N|P|G|Z|EB|OL)\]/i.test(trimmedLine) &&
            trimmedLine.length > 40;
        const formatHint = /字体|字号|行距|行间距|对齐|缩进|加粗|页边距|纸张|页眉|页脚|页码|标题|正文|表格|宋体|黑体|仿宋|楷体|小标宋|微软雅黑|磅|倍行距|首行|字符/i;
        if (looksLikeRef && !formatHint.test(trimmedLine)) {
            dropped += 1;
            continue;
        }
        if (!formatHint.test(trimmedLine) && trimmedLine.length > 90) {
            dropped += 1;
            continue;
        }
        kept.push(trimmedLine);
        if (kept.join('\n').length >= limit) break;
    }
    return { text: kept.join('\n'), dropped };
}

/** 排版脚本回传的提示码 → 中文说明 */
function formatWarning(warning: string): string {
    const detected = warning.match(/^list-detected:\s*(\d+)/);
    if (detected) {
        return `文档里有 ${detected[1]} 个列表段落，排版时已清除列表符号，统一按正文段落格式`;
    }
    const list = warning.match(/^keep-list-indent:\s*(\d+)/);
    if (list) {
        return `文档里有 ${list[1]} 个带项目符号/编号的段落，已清除列表符号，统一按正文段落格式`;
    }
    const bullet = warning.match(/^bullet-removed:\s*(\d+)/);
    if (bullet) {
        return `已移除 ${bullet[1]} 处项目符号（黑点噪点）`;
    }
    const cleaned = warning.match(/^list-cleaned:\s*(\d+)/);
    if (cleaned) {
        return `已清理 ${cleaned[1]} 处列表格式（黑点/编号噪点）`;
    }
    const bulletText = warning.match(/^bullet-text-removed:\s*(\d+)/);
    if (bulletText) {
        return `已移除 ${bulletText[1]} 处段首的符号字符（黑点噪点）`;
    }
    const revisions = warning.match(/^revisions-accepted:\s*(\d+)/);
    if (revisions) {
        return `已接受 ${revisions[1]} 处修订标记`;
    }
    const comments = warning.match(/^comments-deleted:\s*(\d+)/);
    if (comments) {
        return `已删除 ${comments[1]} 条批注`;
    }
    const structMatch = warning.match(/^struct-applied:\s*(\d+)/);
    if (structMatch) {
        return `已给 ${structMatch[1]} 处结构章节套用独立格式`;
    }
    const structSkipped = warning.match(/^struct-skipped:\s*(\d+)/);
    if (structSkipped) {
        return `${structSkipped[1]} 处结构段落没有独立格式，已保持原文不变`;
    }
    const autoStructure = warning.match(/^auto-structure:\s*(.+)$/);
    if (autoStructure) {
        const items = autoStructure[1]
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
            .map((item) => {
                const [role, range] = item.split(':');
                const label = STRUCTURE_META[role as StructureRole]?.label ?? role;
                return `${label}（第 ${range?.replace('-', '～')} 段）`;
            });
        return `已自动识别并跳过正文格式：${items.join('、')}`;
    }
    return warning;
}

function seconds(since: number): string {
    return (since / 1000).toFixed(1);
}

function GroupHead({title, hint, summary}: {title: string; hint: string; summary: React.ReactNode}) {
    return (
        <div className="doc-format__group-head">
            <span className="doc-format__group-title">{title}</span>
            <span className="doc-format__group-hint">{hint}</span>
            {summary}
        </div>
    );
}

export default function DocumentFormatModal({open, onClose}: Props) {
    const [presetKey, setPresetKey] = useState<PresetKey>('official');
    const [profile, setProfile] = useState<DocumentFormatProfile>(() => presetProfile('official'));
    const [sourcePath, setSourcePath] = useState('');
    const [sourceName, setSourceName] = useState('');
    const [outputDir, setOutputDir] = useState('');
    const [outputName, setOutputName] = useState('');

    const [requirementPath, setRequirementPath] = useState('');
    const [requirementName, setRequirementName] = useState('');
    const [requirementText, setRequirementText] = useState('');
    const [requirementMeta, setRequirementMeta] = useState<{charCount: number; truncated: boolean} | null>(null);
    const [stage, setStage] = useState<RequirementStage>('idle');
    const [elapsed, setElapsed] = useState(0);
    const [requirementError, setRequirementError] = useState('');
    const [sourceInfo, setSourceInfo] = useState<SourceInfo | null>(null);

    const [busy, setBusy] = useState<'template' | 'apply' | null>(null);
    const [result, setResult] = useState<FormatResult | null>(null);
    const [activeKeys, setActiveKeys] = useState<string[]>(['page', 'title', 'body']);
    const [structureScan, setStructureScan] = useState<{
        loading: boolean;
        sections: StructureSection[];
        notes: string[];
        summary: string;
        error: string;
    } | null>(null);

    const runIdRef = useRef(0);
    const cancelRef = useRef(false);
    const startedAtRef = useRef(0);

    useEffect(() => {
        if (open) {
            setResult(null);
            // 载入上次保存的排版方案：同一份格式要求不必反复跑模型
            let cancelled = false;
            Promise.resolve(desktopApi.loadDocFormatProfile?.())
                .then((saved) => {
                    if (cancelled || !saved) return;
                    const loaded = saved as DocumentFormatProfile;
                    // 已识别的结构范围是跟段落索引绑定的，不复用到别的文档；
                    // 结构章节格式（structureSpecs）与正文/页面格式照常复用
                    delete loaded.structures;
                    setProfile(loaded);
                })
                .catch(() => {});
            return () => {
                cancelled = true;
            };
        }
        // 关闭弹窗时丢弃仍在进行的 AI 解析结果
        runIdRef.current += 1;
        cancelRef.current = true;
        setStage('idle');
        return undefined;
    }, [open]);

    const analyzing = stage === 'extract' || stage === 'think' || stage === 'apply';

    useEffect(() => {
        if (!analyzing) return;
        const timer = window.setInterval(() => setElapsed(performance.now() - startedAtRef.current), 200);
        return () => window.clearInterval(timer);
    }, [analyzing]);

    const outputPath = useMemo(() => {
        const name = ensureDocxSuffix(outputName.trim());
        if (!name) return outputDir;
        return joinPath(outputDir, name);
    }, [outputDir, outputName]);

    const applyPreset = useCallback((key: PresetKey) => {
        setPresetKey(key);
        setProfile(presetProfile(key));
        // 预设换了，AI 读取结果的对照就失效了，避免显示过期数据
        setSourceInfo(null);
    }, []);

    const updateSection = useCallback(
        (role: SectionRole, next: DocumentFormatProfile['sections'][SectionRole]) => {
            setProfile((prev) => ({...prev, sections: {...prev.sections, [role]: next}}));
        },
        []
    );

    /* ------------------------------------------------ 扫描文档结构（封面/目录/致谢等结构章节） */

    const scanStructure = useCallback(async () => {
        if (!desktopApi.docFormatLlm || !desktopApi.pickDocxPath) {
            message.error('当前运行环境不支持 AI 扫描结构，请使用桌面安装版');
            return;
        }
        setStructureScan({ loading: true, sections: [], notes: [], summary: '', error: '' });
        try {
            // 结构范围与段落索引必须来自待排版的同一份文档。
            const picked = await desktopApi.pickDocxPath();
            if (!picked) {
                setStructureScan({ loading: false, sections: [], notes: [], summary: '', error: '未选择文档' });
                return;
            }
            setSourcePath(picked.path);
            setSourceName(picked.fileName);
            setOutputDir((prev) => prev || dirname(picked.path));
            setOutputName((prev) => prev || `${baseName(picked.fileName)}_已排版.docx`);
            const skeleton = await extractStructureSkeleton({ base64: picked.base64, fileName: picked.fileName });
            if (skeleton.length === 0) {
                setStructureScan({ loading: false, sections: [], notes: [], summary: '', error: '没有检测到可读的段落' });
                return;
            }

            const prompt = buildStructurePrompt(skeleton);
            const response = await desktopApi.docFormatLlm({
                system: prompt.system,
                user: prompt.user,
                temperature: 0.1,
                maxTokens: 2048,
                timeoutSecs: 120,
            });
            const analysis = applyStructureResponse(response.content, profile);
            setStructureScan({
                loading: false,
                sections: analysis.sections,
                notes: analysis.notes,
                summary: analysis.summary,
                error: '',
            });
            // 将结构章节合并进当前格式明细
            setProfile((prev) => ({
                ...prev,
                structures: analysis.sections,
            }));
            if (analysis.sections.length > 0) {
                setActiveKeys(['page', ...analysis.sections.map((s) => s.role).slice(0, 4)]);
                message.success(`已识别 ${analysis.sections.length} 处结构章节`);
            } else {
                message.info('未检测到明显的结构章节，可以手动在下面补充');
            }
        } catch (error) {
            setStructureScan((prev) => ({ ...(prev ?? { loading: false, sections: [], notes: [], summary: '', error: '' }), loading: false, error: toMessage(error) }));
            message.error(toMessage(error));
        }
    }, [profile]);

    /* ------------------------------------------------ AI 读取格式要求 */

    const runAnalysis = useCallback(
        async (text: string, fileName: string, truncated: boolean) => {
            const content = text.trim();
            if (!content) {
                message.warning('先选一份格式要求文档，或直接把排版要求写进文本框');
                setStage('idle');
                return;
            }
            if (!desktopApi.docFormatLlm) {
                message.error('当前运行环境不支持 AI 解析，请使用桌面安装版');
                setStage('idle');
                return;
            }
            const llm = desktopApi.docFormatLlm;

            const runId = runIdRef.current + 1;
            runIdRef.current = runId;
            cancelRef.current = false;
            startedAtRef.current = performance.now();
            setElapsed(0);
            setRequirementError('');
            setSourceInfo(null);
            setStage('think');

            // 基线是「当前格式明细」：要求文档没提到的项目保持现有取值，不重置成模板默认
            const base = profile;
            // 参考文献条目等无关内容压长模型输入，让模型更快返回
            const processed = trimRequirementText(content);
            const prompt = buildRequirementPrompt(processed.text, {
                fileName,
                truncated: truncated || processed.text.length < content.length / 2,
            });

            try {
                let analysis: RequirementAnalysis | null = null;
                let lastError = '';
                let model = '';
                let elapsedMs = 0;
                let truncatedByModel = false;

                for (let attempt = 0; attempt < 2 && !analysis; attempt += 1) {
                    const user =
                        attempt === 0
                            ? prompt.user
                            : `${prompt.user}\n\n【注意】你上一次的输出不是合法 JSON。请只输出一个 JSON 对象，不要任何解释，也不要用代码块包裹。`;
                    const response = await llm({
                        system: prompt.system,
                        user,
                        temperature: 0.1,
                        maxTokens: 1536,
                        timeoutSecs: 150,
                    });
                    if (runId !== runIdRef.current) return;
                    model = response.model;
                    elapsedMs = response.elapsedMs;
                    if (response.finishReason === 'length') truncatedByModel = true;
                    try {
                        analysis = applyRequirementResponse(response.content, base);
                    } catch (error) {
                        lastError = toMessage(error);
                    }
                }

                if (runId !== runIdRef.current) return;
                if (!analysis) throw new Error(lastError || 'AI 返回的内容无法解析');
                if (analysis.roles.length === 0) {
                    throw new Error('AI 没有从这份内容里读出可用的排版参数，确认一下文档写的是字体字号、行距这类要求');
                }

                const applied = analysis;
                const notes = [...applied.notes];
                if (truncatedByModel) {
                    notes.push('模型输出被长度上限截断，可能有部分要求没读全，建议把要求文档拆短后重新读取');
                }
                setStage('apply');
                setProfile(applied.profile);
                const focusRoles = applied.changedRoles.slice(0, 4);
                setActiveKeys(['page', ...focusRoles]);
                setSourceInfo({
                    mode: 'llm',
                    fileName: fileName || '手写要求',
                    summary: applied.summary,
                    roles: applied.roles,
                    missing: SECTION_ORDER.filter((role) => !applied.roles.includes(role)),
                    changes: applied.roles.map((role) => ({
                        role,
                        text: describeBlock(applied.profile.sections[role]),
                        before: applied.changedRoles.includes(role)
                            ? describeBlock(base.sections[role])
                            : undefined,
                        filled: applied.filled[role] ?? [],
                    })),
                    pageFilled: applied.pageFilled,
                    tableFilled: applied.tableFilled,
                    structureFilled: applied.structureSpecFilled,
                    notes,
                    model,
                    elapsedMs,
                    raw: applied.raw,
                });
                // 落盘：下次打开弹窗直接复用这次读出来的方案
                Promise.resolve(desktopApi.saveDocFormatProfile?.(applied.profile)).catch(() => {});
                setStage('done');
                message.success(
                    `已回填 ${applied.roles.length} 项格式要求，其中 ${applied.changedRoles.length} 项改变了原有取值`
                );
            } catch (error) {
                if (runId !== runIdRef.current) return;
                setRequirementError(toMessage(error));
                setStage('error');
            }
        },
        [profile]
    );

    const cancelAnalysis = useCallback(() => {
        runIdRef.current += 1;
        cancelRef.current = true;
        setStage('idle');
        setElapsed(0);
        message.info('已取消 AI 解析');
    }, []);

    const pickRequirementDoc = useCallback(async () => {
        if (!desktopApi.pickDocxPath) {
            message.error('当前运行环境不支持选择本地文件，请使用桌面安装版');
            return;
        }
        try {
            const picked = await desktopApi.pickDocxPath();
            if (!picked) return;
            setRequirementPath(picked.path);
            setRequirementName(picked.fileName);
            setRequirementError('');
            setSourceInfo(null);
            cancelRef.current = false;
            startedAtRef.current = performance.now();
            setElapsed(0);
            setStage('extract');
            // 先让进度条画出来，再开始解压解析 docx
            await new Promise((resolve) => window.setTimeout(resolve, 40));

            const extracted = await extractDocxPlainText(picked, 16000);
            if (cancelRef.current) {
                setStage('idle');
                return;
            }
            setRequirementText(extracted.text);
            setRequirementMeta({charCount: extracted.charCount, truncated: extracted.truncated});
            if (!extracted.text.trim()) {
                setStage('error');
                setRequirementError(
                    '这份文档里没有可读的文字要求。如果它是「已经按目标格式排好版」的模板文档，请改用「套用模板文档格式」。'
                );
                return;
            }
            await runAnalysis(extracted.text, picked.fileName, extracted.truncated);
        } catch (error) {
            setStage('error');
            setRequirementError(toMessage(error));
        }
    }, [runAnalysis]);

    /* ------------------------------------------- 模板文档（规则解析） */

    const importTemplate = useCallback(async () => {
        if (!desktopApi.pickDocxPath) {
            message.error('当前运行环境不支持选择本地文件，请使用桌面安装版');
            return;
        }
        try {
            const picked = await desktopApi.pickDocxPath();
            if (!picked) return;
            setBusy('template');
            setSourceInfo(null);
            const parsed = await parseFormatFromDocx(
                {base64: picked.base64, fileName: picked.fileName},
                presetProfile(presetKey)
            );
            setProfile(parsed.profile);
            setActiveKeys(['page', ...parsed.matched.slice(0, 4)]);
            setSourceInfo({
                mode: 'template',
                fileName: picked.fileName,
                summary: parsed.summary,
                roles: parsed.matched,
                missing: parsed.missing,
                changes: parsed.matched.map((role) => ({
                    role,
                    text: describeBlock(parsed.profile.sections[role]),
                })),
                pageFilled: [],
                tableFilled: [],
                structureFilled: [],
                notes: ['按文档里实际使用的字体字号抄写，没有文字要求解读，适合公司或上级单位的模板'],
                elapsedMs: 0,
                raw: parsed.summary,
            });
            message.success(`已套用「${picked.fileName}」的格式`);
        } catch (error) {
            message.error(toMessage(error));
        } finally {
            setBusy(null);
        }
    }, [presetKey]);

    /* ------------------------------------------------------ 源文档 / 输出 */

    const pickSource = useCallback(async () => {
        if (!desktopApi.pickDocxPath) {
            message.error('当前运行环境不支持选择本地文件，请使用桌面安装版');
            return;
        }
        try {
            const picked = await desktopApi.pickDocxPath();
            if (!picked) return;
            setSourcePath(picked.path);
            setSourceName(picked.fileName);
            setOutputDir((prev) => prev || dirname(picked.path));
            setOutputName((prev) => prev || `${baseName(picked.fileName)}_已排版.docx`);
        } catch (error) {
            message.error(toMessage(error));
        }
    }, []);

    const pickOutputDir = useCallback(async () => {
        try {
            const picked = await desktopApi.selectFolder();
            if (picked) setOutputDir(picked);
        } catch (error) {
            message.error(toMessage(error));
        }
    }, []);

    const resetProfile = useCallback(() => {
        setProfile(presetProfile(presetKey));
        setSourceInfo(null);
        setStage('idle');
        message.info('已恢复为模板默认值');
    }, [presetKey]);

    const startFormatting = useCallback(async () => {
        if (!sourcePath.trim()) {
            message.warning('请先选择需要排版的 Word 文档');
            return;
        }
        if (!outputPath) {
            message.warning('请选择输出位置');
            return;
        }
        if (!desktopApi.applyDocumentFormat) {
            message.error('当前运行环境不支持文档排版，请使用桌面安装版');
            return;
        }
        const request: DocumentFormatRequest = {
            sourcePath: sourcePath.trim(),
            outputPath,
            page: profile.page,
            sections: profile.sections,
            table: profile.table,
            options: profile.options,
            structures: profile.structures,
            structureSpecs: profile.structureSpecs,
        };
        setBusy('apply');
        setResult(null);
        try {
            const response = (await desktopApi.applyDocumentFormat(request)) as FormatResult;
            setResult(response);
            message.success('排版完成');
        } catch (error) {
            message.error(toMessage(error));
        } finally {
            setBusy(null);
        }
    }, [outputPath, profile, sourcePath]);

    /* ------------------------------------------ 结构章节独立格式（封面/目录等不受正文格式影响） */

    const updateStructureSpec = useCallback((role: StructureRole, next: BlockSpec) => {
        setProfile((prev) => ({
            ...prev,
            structureSpecs: {
                ...(prev.structureSpecs ?? {}),
                [role]: next,
            },
            structures: prev.structures?.map((section) =>
                section.role === role ? {...section, spec: next} : section
            ),
        }));
    }, []);

    /* ---------------------------------------------------------- 明细折叠 */

    const collapseItems = useMemo(() => {
        const pageItem = {
            key: 'page',
            label: (
                <GroupHead
                    title="页面设置"
                    hint="纸张 · 方向 · 页边距 · 分栏"
                    summary={
                        <span className="doc-format__summary">
                            <span className="doc-format__chip">{profile.page.paperSize}</span>
                            <span className="doc-format__chip">{ASPECT_LABEL[profile.page.orientation]}</span>
                            <span className="doc-format__chip">
                                边距 {profile.page.marginTopCm}/{profile.page.marginBottomCm}/
                                {profile.page.marginLeftCm}/{profile.page.marginRightCm} 厘米
                            </span>
                        </span>
                    }
                />
            ),
            children: (
                <PageEditor
                    page={profile.page}
                    onChange={(patch) => setProfile((prev) => ({...prev, page: {...prev.page, ...patch}}))}
                />
            ),
        };

        const blockItems = SECTION_ORDER.map((role) => {
            const block = profile.sections[role];
            return {
                key: role,
                label: (
                    <GroupHead
                        title={SECTION_META[role].label}
                        hint={SECTION_META[role].hint}
                        summary={
                            <>
                                {fontSummary(block.font)}
                                {role === 'pageNumber' ? null : paragraphSummary(block.paragraph)}
                            </>
                        }
                    />
                ),
                children: (
                    <BlockEditor
                        block={block}
                        onChange={(next) => updateSection(role, next)}
                        allowStyleNames={role !== 'pageNumber'}
                    />
                ),
            };
        });

        const tableItem = {
            key: 'table',
            label: (
                <GroupHead
                    title="表格"
                    hint="表格文字 · 边框 · 底纹"
                    summary={
                        <span className="doc-format__summary">
                            {fontSummary(profile.table.font)}
                            <span className="doc-format__chip">
                                {profile.table.borderStyle === 'none'
                                    ? '无边框'
                                    : `边框 ${profile.table.borderSizePt} 磅`}
                            </span>
                        </span>
                    }
                />
            ),
            children: (
                <>
                    <p className="doc-format__hint" style={{marginTop: 0, marginBottom: 14}}>
                        表格内的文字沿用下方字体与段落设置，边框和底纹单独配置
                    </p>
                    <BlockEditor
                        block={{
                            font: profile.table.font,
                            paragraph: profile.table.paragraph,
                            styleNames: [],
                        }}
                        onChange={(next) =>
                            setProfile((prev) => ({
                                ...prev,
                                table: {...prev.table, font: next.font, paragraph: next.paragraph},
                            }))
                        }
                        allowStyleNames={false}
                    />
                    <p className="doc-format__group-title" style={{margin: '18px 0 12px'}}>
                        边框与底纹
                    </p>
                    <TableBorderEditor
                        table={profile.table}
                        onChange={(patch) => setProfile((prev) => ({...prev, table: {...prev.table, ...patch}}))}
                    />
                </>
            ),
        };

        const structureItems = (() => {
            const roles = new Set<StructureRole>([
                ...Object.keys(profile.structureSpecs ?? {}).filter(
                    (key) => STRUCTURE_ORDER.includes(key as StructureRole)
                ) as StructureRole[],
                ...(profile.structures ?? []).map((section) => section.role),
            ]);
            return STRUCTURE_ORDER.filter((role) => roles.has(role)).map((role) => {
                const section = profile.structures?.find((s) => s.role === role);
                const spec =
                    section?.spec ?? profile.structureSpecs?.[role] ?? createStructureSpec(role);
                const range = section
                    ? `第 ${section.startParaIndex}-${section.endParaIndex} 段${
                          section.pageStart != null ? `（第 ${section.pageStart} 页起）` : ''
                      }`
                    : '（范围待“扫描文档结构”识别）';
                return {
                    key: role,
                    label: (
                        <GroupHead
                            title={STRUCTURE_META[role].label}
                            hint={STRUCTURE_META[role].hint}
                            summary={
                                <>
                                    {fontSummary(spec.font)}
                                    <span className="doc-format__chip">{range}</span>
                                </>
                            }
                        />
                    ),
                    children: (
                        <>
                            <p className="doc-format__hint" style={{marginTop: 0, marginBottom: 14}}>
                                这个章节不套正文的字体字号，而是按下面独立设置；识别到的范围
                                不会被正文格式覆盖，也没有独立格式时保持原文档原样。
                            </p>
                            <BlockEditor
                                block={spec}
                                onChange={(next) => updateStructureSpec(role, next)}
                            />
                        </>
                    ),
                };
            });
        })();

        return [pageItem, ...blockItems, tableItem, ...structureItems];
    }, [profile, updateSection, updateStructureSpec]);

    /* ------------------------------------------------------------ 进度 */

    const stageRank = stage === 'extract' ? 0 : stage === 'think' ? 1 : stage === 'apply' ? 2 : -1;

    const percent = useMemo(() => {
        if (stage === 'extract') return 10;
        if (stage === 'apply') return 96;
        if (stage === 'think') {
            // 模型耗时不可预测：25 秒内线性逼近 85%，之后放慢爬到 92%，避免进度条卡在 100%
            return Math.min(92, 18 + Math.round((Math.min(elapsed, 25000) / 25000) * 67) + Math.round(Math.min(elapsed, 120000) / 120000 * 7));
        }
        return 0;
    }, [elapsed, stage]);

    const stageSteps = [
        {
            label: '提取要求文档文字',
            meta: requirementMeta
                ? `${requirementMeta.charCount} 字${requirementMeta.truncated ? '（已截断）' : ''}`
                : requirementText
                  ? `${requirementText.length} 字`
                  : '',
        },
        {
            label: 'AI 理解排版要求',
            meta: stage === 'think' ? `已用 ${seconds(elapsed)} 秒` : '',
        },
        {
            label: '套用格式参数',
            meta: '',
        },
    ];

    const presetDescription = PRESETS.find((item) => item.key === presetKey)?.description ?? '';
    const canStart = busy === null && !analyzing;

    return (
        <Modal
            open={open}
            title="文档排版"
            width={1000}
            onCancel={onClose}
            destroyOnHidden
            styles={{body: {maxHeight: '68vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 6}}}
            footer={
                <div className="doc-format__footer">
                    <span className="doc-format__hint">
                        排版依赖本机 Microsoft Word；结果会另存为新文件，不会覆盖原文档
                    </span>
                    <Space>
                        <Button onClick={onClose}>关闭</Button>
                        <Button icon={<ReloadOutlined/>} onClick={resetProfile} disabled={!canStart}>
                            恢复模板默认
                        </Button>
                        <Button
                            type="primary"
                            icon={<ThunderboltOutlined/>}
                            loading={busy === 'apply'}
                            disabled={!canStart}
                            onClick={startFormatting}
                        >
                            开始排版
                        </Button>
                    </Space>
                </div>
            }
        >
            <ConfigProvider locale={zhCN}>
                <div className="doc-format">
                    <section className="doc-format__section">
                        <p className="doc-format__section-title">
                            要排版的文档
                            <span>这份文档只负责被排版，规格来自下面的格式要求</span>
                        </p>

                        <div className="doc-format__row">
                            <span className="doc-format__label">源文档</span>
                            <Input
                                value={sourcePath}
                                placeholder="选择或粘贴需要排版的 .docx 路径"
                                onChange={(event) => {
                                    setSourcePath(event.target.value);
                                    setSourceName(event.target.value.split(/[\\/]/).pop() ?? '');
                                }}
                                allowClear
                            />
                            <Button icon={<FileWordOutlined/>} onClick={pickSource}>
                                选择文档
                            </Button>
                        </div>

                        <div className="doc-format__row">
                            <span className="doc-format__label">输出位置</span>
                            <Input
                                value={outputDir}
                                placeholder="选择输出文件夹"
                                onChange={(event) => setOutputDir(event.target.value)}
                                allowClear
                            />
                            <Button icon={<FolderOpenOutlined/>} onClick={pickOutputDir}>
                                选择文件夹
                            </Button>
                        </div>

                        <div className="doc-format__row doc-format__row--stack">
                            <span className="doc-format__label">输出文件名</span>
                            <Input
                                value={outputName}
                                placeholder={
                                    sourceName ? `${baseName(sourceName)}_已排版.docx` : '例如：报告_已排版.docx'
                                }
                                onChange={(event) => setOutputName(event.target.value)}
                            />
                        </div>

                        <p className="doc-format__hint">
                            {outputPath ? `将输出到：${outputPath}` : '还没有选择输出位置'}
                        </p>
                    </section>

                    <section className="doc-format__section">
                        <p className="doc-format__section-title">
                            格式要求（AI 读取 Word 里的要求）
                            <span>把写着排版要求的 Word 交给 AI，读出的字体字号会自动填进下面的格式明细</span>
                        </p>

                        <div className="doc-format__row">
                            <span className="doc-format__label">要求文档</span>
                            <Input
                                readOnly
                                value={requirementPath}
                                placeholder="选择一份写着排版要求的 .docx，例如「xxx格式要求.docx」"
                                onClick={pickRequirementDoc}
                                suffix={
                                    requirementPath ? (
                                        <span
                                            className="doc-format__clear"
                                            role="button"
                                            tabIndex={0}
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                setRequirementPath('');
                                                setRequirementName('');
                                                setRequirementText('');
                                                setRequirementMeta(null);
                                                setSourceInfo(null);
                                                setStage('idle');
                                            }}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter' || event.key === ' ') {
                                                    setRequirementPath('');
                                                    setRequirementName('');
                                                    setRequirementText('');
                                                    setRequirementMeta(null);
                                                    setSourceInfo(null);
                                                    setStage('idle');
                                                }
                                            }}
                                        >
                                            清空
                                        </span>
                                    ) : null
                                }
                            />
                            <Button icon={<ImportOutlined/>} loading={stage === 'extract'} onClick={pickRequirementDoc}>
                                选择要求文档
                            </Button>
                        </div>

                        <div className="doc-format__requirement">
                            <div className="doc-format__requirement-head">
                                <span className="doc-format__label">要求文字</span>
                                <span className="doc-format__requirement-hint">
                                    {requirementMeta
                                        ? `已从「${requirementName}」读取 ${requirementMeta.charCount} 字${
                                              requirementMeta.truncated ? '（内容超长，已截断）' : ''
                                          }，可以直接改，改完再让 AI 读一次`
                                        : '选好要求文档会自动填进来；也可以直接把要求写在这里'}
                                </span>
                            </div>
                            <Input.TextArea
                                value={requirementText}
                                onChange={(event) => {
                                    setRequirementText(event.target.value);
                                    setRequirementMeta(null);
                                }}
                                autoSize={{minRows: 2, maxRows: 8}}
                                placeholder="例如：大标题用小标宋二号居中；正文仿宋三号，首行缩进两字符，固定行距 28 磅；表格用宋体五号"
                            />
                        </div>

                        <div className="doc-format__actions">
                            <Button
                                type="primary"
                                icon={<RobotOutlined/>}
                                loading={stage === 'think' || stage === 'apply'}
                                disabled={stage === 'extract' || busy !== null || !requirementText.trim()}
                                onClick={() =>
                                    runAnalysis(
                                        requirementText,
                                        requirementName || '手写要求',
                                        requirementMeta?.truncated ?? false
                                    )
                                }
                            >
                                {sourceInfo?.mode === 'llm' ? '重新让 AI 读取' : '让 AI 读取格式要求'}
                            </Button>
                            <Button icon={<ImportOutlined/>} loading={busy === 'template'} disabled={analyzing} onClick={importTemplate}>
                                套用模板文档格式
                            </Button>
                            <Button
                                icon={<FileWordOutlined/>}
                                loading={structureScan?.loading}
                                disabled={analyzing || structureScan?.loading}
                                onClick={scanStructure}
                            >
                                扫描文档结构
                            </Button>
                            <span className="doc-format__actions-hint">
                                AI 读取要 10～40 秒（模型长短不一）；如果手头是一份「已经按目标格式排好版」的模板文档，用右边按钮直接抄格式，几秒完成；<br/>
                                「扫描文档结构」会先选待排版文档，识别封面、目录、摘要、声明、致谢等章节。识别到的章节不套正文格式、不清理原有内容；正文按下方设置排版（只读段落骨架，不把正文发给模型）
                            </span>
                        </div>

                        {/* 结构章节扫描结果回显 */}
                        {structureScan && (
                            <div className="doc-format__result-card">
                                <div className="doc-format__result-head">
                                    <span className="doc-format__result-title">文档结构扫描结果</span>
                                    {structureScan.loading && (
                                        <span className="doc-format__result-badge">扫描中…</span>
                                    )}
                                    {structureScan.error && (
                                        <span className="doc-format__result-badge" style={{color: '#ff4d4f'}}>扫描失败</span>
                                    )}
                                </div>
                                {structureScan.error && (
                                    <div className="doc-format__result-error">{structureScan.error}</div>
                                )}
                                {!structureScan.loading && structureScan.sections.length > 0 && (
                                    <div className="doc-format__result-list">
                                        {structureScan.sections.map((section, i) => (
                                            <div key={i} className="doc-format__result-item">
                                                <span className="doc-format__result-role">
                                                    {STRUCTURE_META[section.role].label}
                                                </span>
                                                <span className="doc-format__result-range">
                                                    第 {section.startParaIndex}-{section.endParaIndex} 段
                                                    {section.pageStart != null && `（第 ${section.pageStart} 页起）`}
                                                </span>
                                                <span className="doc-format__result-conf">
                                                    {section.confidence != null ? `置信度 ${(section.confidence * 100).toFixed(0)}%` : ''}
                                                </span>
                                            </div>
                                        ))}
                                        <div className="doc-format__result-summary">{structureScan.summary}</div>
                                        {structureScan.notes.length > 0 && (
                                            <div className="doc-format__result-notes">
                                                {structureScan.notes.map((n, i) => (
                                                    <div key={i} className="doc-format__result-note">• {n}</div>
                                                ))}
                                            </div>
                                        )}
                                        <Button size="small" type="text" onClick={() => setStructureScan(null)}>
                                            清除扫描结果
                                        </Button>
                                    </div>
                                )}
                                {!structureScan.loading && structureScan.sections.length === 0 && !structureScan.error && (
                                    <div className="doc-format__result-empty">未检测到明显的结构章节，可以跳过此步</div>
                                )}
                            </div>
                        )}

                        {analyzing && (
                            <div className="doc-format__progress-card">
                                <div className="doc-format__progress-head">
                                    <span className="doc-format__progress-title">
                                        {stage === 'extract'
                                            ? '正在读取要求文档…'
                                            : stage === 'apply'
                                              ? '正在把参数套进格式明细…'
                                              : '正在让 AI 理解排版要求…'}
                                    </span>
                                    <span className="doc-format__progress-time">已用 {seconds(elapsed)} 秒</span>
                                    <Button size="small" type="text" onClick={cancelAnalysis}>
                                        取消
                                    </Button>
                                </div>
                                <div className="doc-format__progress">
                                    <div className="doc-format__progress-bar" style={{width: `${percent}%`}} />
                                </div>
                                <ul className="doc-format__steps">
                                    {stageSteps.map((step, index) => {
                                        const done = stageRank > index;
                                        const active = stageRank === index;
                                        return (
                                            <li
                                                key={step.label}
                                                className={
                                                    done
                                                        ? 'doc-format__step doc-format__step--done'
                                                        : active
                                                          ? 'doc-format__step doc-format__step--active'
                                                          : 'doc-format__step'
                                                }
                                            >
                                                <span className="doc-format__step-icon">
                                                    {done ? (
                                                        <CheckCircleFilled/>
                                                    ) : active ? (
                                                        <LoadingOutlined/>
                                                    ) : (
                                                        <ClockCircleOutlined/>
                                                    )}
                                                </span>
                                                <span className="doc-format__step-label">{step.label}</span>
                                                {step.meta && <span className="doc-format__step-meta">{step.meta}</span>}
                                            </li>
                                        );
                                    })}
                                </ul>
                                {stage === 'think' && (
                                    <p className="doc-format__progress-tip">
                                        模型读长文时可能停在同一进度较久，属正常现象；可以取消后手动调参，不会影响已选的源文档
                                    </p>
                                )}
                            </div>
                        )}

                        {stage === 'error' && (
                            <Alert
                                style={{marginTop: 12}}
                                type="error"
                                showIcon
                                message="没能读到格式要求"
                                description={
                                    <>
                                        <div>{requirementError}</div>
                                        <div className="doc-format__hint" style={{marginTop: 4}}>
                                            可以改一下上面的「要求文字」再点一次；或者手动在「格式明细」里逐项设置
                                        </div>
                                    </>
                                }
                                closable
                                onClose={() => setStage('idle')}
                            />
                        )}

                        {sourceInfo && (
                            <Alert
                                style={{marginTop: 12}}
                                type={sourceInfo.mode === 'llm' ? 'success' : 'info'}
                                showIcon
                                message={
                                    sourceInfo.mode === 'llm'
                                        ? `AI 已读取「${sourceInfo.fileName}」的格式要求（用时 ${seconds(
                                              sourceInfo.elapsedMs
                                          )} 秒，模型 ${sourceInfo.model ?? '默认'}）`
                                        : `已套用「${sourceInfo.fileName}」的格式（模板模式）`
                                }
                                description={
                                    <>
                                        {sourceInfo.summary && <div>{sourceInfo.summary}</div>}
                                        {sourceInfo.mode === 'llm' && (
                                            <div className="doc-format__filled-line">
                                                页面回填：
                                                {describeFilledFields(sourceInfo.pageFilled) || '未读到'}
                                                ；表格回填：
                                                {describeFilledFields(sourceInfo.tableFilled) || '未读到'}
                                                ；结构章节回填：
                                                {describeStructureSpecFilled(sourceInfo.structureFilled) || '未读到'}
                                            </div>
                                        )}
                                        <div className="doc-format__change-list">
                                            {sourceInfo.changes.map((change) => (
                                                <div key={change.role} className="doc-format__change-row">
                                                    <Tag color={change.before ? 'blue' : 'default'}>
                                                        {SECTION_META[change.role].label}
                                                    </Tag>
                                                    {change.before && (
                                                        <>
                                                            <span className="doc-format__change-before">
                                                                {change.before}
                                                            </span>
                                                            <span className="doc-format__change-arrow">→</span>
                                                        </>
                                                    )}
                                                    <span>{change.text}</span>
                                                    {change.filled && change.filled.length > 0 && (
                                                        <span className="doc-format__change-filled">
                                                            回填 {change.filled.length} 项：{describeFilledFields(change.filled)}
                                                        </span>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                        {sourceInfo.missing.length > 0 && (
                                            <div className="doc-format__change-missing">
                                                文档没提到，保持原值：
                                                {sourceInfo.missing.map((role) => (
                                                    <Tag key={role}>{SECTION_META[role].label}</Tag>
                                                ))}
                                            </div>
                                        )}
                                        {sourceInfo.notes.length > 0 && (
                                            <ul className="doc-format__result-list">
                                                {sourceInfo.notes.map((note, index) => (
                                                    <li key={index}>{note}</li>
                                                ))}
                                            </ul>
                                        )}
                                        {sourceInfo.raw && (
                                            <Collapse
                                                ghost
                                                size="small"
                                                className="doc-format__raw-collapse"
                                                items={[
                                                    {
                                                        key: 'raw',
                                                        label:
                                                            sourceInfo.mode === 'llm'
                                                                ? '查看模型返回的原始 JSON'
                                                                : '查看解析摘要',
                                                        children: <pre className="doc-format__raw">{sourceInfo.raw}</pre>,
                                                    },
                                                ]}
                                            />
                                        )}
                                    </>
                                }
                                closable
                                onClose={() => setSourceInfo(null)}
                            />
                        )}
                    </section>

                    <section className="doc-format__section">
                        <p className="doc-format__section-title">
                            格式明细
                            <span>AI 只回填要求里写到的参数，没提到的保持当前取值；点开任意一项可看到全部参数</span>
                        </p>

                        <div className="doc-format__row doc-format__row--stack" style={{marginBottom: 12}}>
                            <span className="doc-format__label">模板预设</span>
                            <div className="doc-format__preset">
                                <Select
                                    value={presetKey}
                                    onChange={(value) => applyPreset(value as PresetKey)}
                                    options={PRESETS.map((item) => ({value: item.key, label: item.label}))}
                                />
                                <span className="doc-format__preset-desc">{presetDescription}</span>
                            </div>
                        </div>

                        <Collapse
                            className="doc-format__collapse"
                            size="small"
                            items={collapseItems}
                            activeKey={activeKeys}
                            onChange={(keys) => setActiveKeys(Array.isArray(keys) ? keys : [keys])}
                        />
                    </section>

                    <section className="doc-format__section">
                        <p className="doc-format__section-title">
                            执行选项
                            <span>控制排版时覆盖哪些范围</span>
                        </p>
                        <div className="doc-format__grid">
                            {([
                                ['clearDirectFormatting', '清除原有手工格式'],
                                ['inferHeadings', '自动识别标题（文档未使用标题样式时）'],
                                ['applyToTables', '同时排版表格'],
                                ['applyToHeaderFooter', '同时排版页眉页脚'],
                                ['applyToStyles', '同步写入 Word 样式'],
                                ['autoDetectFrontMatter', '论文模式：封面和目录不套正文格式'],
                            ] as Array<[keyof DocumentFormatProfile['options'], string]>).map(([key, label]) => (
                                <label
                                    key={key}
                                    className={
                                        profile.options[key]
                                            ? 'doc-format__toggle doc-format__toggle--on'
                                            : 'doc-format__toggle'
                                    }
                                >
                                    <input
                                        type="checkbox"
                                        checked={profile.options[key]}
                                        onChange={(event) =>
                                            setProfile((prev) => ({
                                                ...prev,
                                                options: {...prev.options, [key]: event.target.checked},
                                            }))
                                        }
                                    />
                                    {label}
                                </label>
                            ))}
                        </div>
                    </section>

                    {result && (
                        <Alert
                            type={result.warnings?.length ? 'warning' : 'success'}
                            showIcon
                            message={`排版完成，用时 ${(result.elapsedMs / 1000).toFixed(1)} 秒`}
                            description={
                                <>
                                    <div style={{wordBreak: 'break-all'}}>{result.outputPath}</div>
                                    <ul className="doc-format__result-list">
                                        <li>处理段落 {result.applied?.paragraphs ?? 0} 段</li>
                                        <li>处理表格 {result.applied?.tables ?? 0} 个</li>
                                        <li>页眉页脚 {result.applied?.headerFooter ?? 0} 处</li>
                                        {result.applied?.structures ? (
                                            <li>结构章节独立格式 {result.applied.structures} 段</li>
                                        ) : null}
                                        {result.warnings?.length > 0 && (
                                            <li>提示：{result.warnings.map(formatWarning).join('；')}</li>
                                        )}
                                    </ul>
                                    {desktopApi.revealInExplorer && (
                                        <Button
                                            size="small"
                                            style={{marginTop: 8}}
                                            onClick={() =>
                                                desktopApi.revealInExplorer?.(result.outputPath).catch(() => undefined)
                                            }
                                        >
                                            打开所在文件夹
                                        </Button>
                                    )}
                                </>
                            }
                        />
                    )}
                </div>
            </ConfigProvider>
        </Modal>
    );
}
