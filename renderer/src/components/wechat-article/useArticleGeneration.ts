import {useRef, useState} from 'react';
import {message} from 'antd';
import {CLOUD_API_BASE_URL, getStoredToken} from '../../api/cloudApi';
import {extractText} from './articleUtils';

type GenerateInput = {
    title: string;
    subtitle: string;
    outline: string;
};

/**
 * AI 正文流式生成。产生的文本交给 appendContent 增量写进稿件，
 * clean 为 true 时调用方需要做一遍 cleanArticleContent。
 */
export function useArticleGeneration(appendContent: (text: string, clean: boolean) => void) {
    const [generating, setGenerating] = useState(false);
    const carryRef = useRef('');

    const generate = ({title, subtitle, outline}: GenerateInput) => {
        const articleTitle = title.trim();
        if (!articleTitle) {
            message.warning('请先填写文章标题');
            return;
        }
        if (generating) {
            window.api.cancelPython();
            return;
        }

        setGenerating(true);
        carryRef.current = '';
        const articleSubtitle = subtitle.trim();
        const articleOutline = outline.trim();
        const direction = [
            articleSubtitle ? `副标题（请保留并融入导语）：${articleSubtitle}` : '',
            articleOutline ? `用户拟定的文章脉络（必须严格遵循；可补充细节但不可偏离）：\n${articleOutline}` : '用户未提供文章脉络，请自行规划合理结构。',
        ].filter(Boolean).join('\n\n');
        const prompt = `请以微信公众号资深内容编辑的身份，围绕标题《${articleTitle}》创作一篇可直接发布的中文公众号文章。\n\n${direction}\n\n请补全导语、每个章节的具体论述和结语。语言自然、有洞察，使用 Markdown 排版：一级标题仅使用文章标题，若有副标题则紧随主标题以引用块呈现；正文用二级标题分段，适当使用加粗和列表。不要解释创作过程，不要包含“以下是文章”等前言。文章必须在结语处结束，不要在正文末尾追加面向用户的提问、下一步建议、封面图建议、保存草稿箱建议、发布确认话术或“请随时吩咐”等 AI 对话内容。`;

        window.api.runPython(
            {
                msg: prompt,
                history: [],
                interruptPrevious: false,
                authToken: getStoredToken() ?? undefined,
                apiUrl: CLOUD_API_BASE_URL,
                logSessionId: `wechat-article-${Date.now()}`,
                isFirstMessage: true,
            },
            (data) => {
                const merged = carryRef.current + data;
                const lines = merged.split('\n');
                carryRef.current = lines.pop() ?? '';
                for (const line of lines) {
                    try {
                        const text = extractText(line.trim());
                        if (text) appendContent(text, true);
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : '生成失败');
                    }
                }
            },
            () => undefined,
            (code) => {
                const tail = carryRef.current.trim();
                if (tail) {
                    try {
                        const text = extractText(tail);
                        if (text) appendContent(text, false);
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : '生成失败');
                    }
                }
                setGenerating(false);
                if (code !== null && code !== 0) {
                    message.error(`生成任务异常结束（退出码 ${code}）`);
                }
            }
        );
    };

    return {generating, generate};
}
