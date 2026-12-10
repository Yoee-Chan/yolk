import {useState} from 'react';
import {message} from 'antd';
import {getStoredToken} from '../../api/cloudApi';

type Options = {
    title: string;
    /** 把 Markdown 图片片段追加到正文末尾 */
    appendContent: (markdown: string) => void;
};

/** 配图弹窗的完整状态与行为：手填 URL、搜索插入、AI 生图 */
export function useArticleImages({title, appendContent}: Options) {
    const [open, setOpen] = useState(false);
    const [tab, setTab] = useState('search');
    const [imageUrl, setImageUrl] = useState('');
    const [caption, setCaption] = useState('');
    const [prompt, setPrompt] = useState('');
    const [loading, setLoading] = useState(false);

    const insertImage = (url: string, imageCaption = '') => {
        const trimmedUrl = url.trim();
        if (!trimmedUrl) {
            message.warning('请先填写图片地址');
            return;
        }
        appendContent(`\n\n![${imageCaption.trim() || '文章配图'}](${trimmedUrl})\n\n`);
        setImageUrl('');
        setCaption('');
        setPrompt('');
        setOpen(false);
        message.success('图片已插入文章');
    };

    const createAiImage = async () => {
        if (!prompt.trim()) {
            message.warning('请描述你想要的配图');
            return;
        }
        setLoading(true);
        try {
            const token = getStoredToken();
            const response = await fetch(`${import.meta.env.VITE_YOLK_API_URL ?? 'http://localhost:8088'}/api/ai/image`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
                body: JSON.stringify({prompt: prompt.trim(), title: title.trim()}),
            });
            const result = await response.json() as {data?: {url?: string}; message?: string};
            if (!response.ok || !result.data?.url) throw new Error(result.message || 'AI 配图生成失败');
            insertImage(result.data.url, caption);
        } catch (error) {
            message.error(error instanceof Error ? error.message : 'AI 配图生成失败');
        } finally {
            setLoading(false);
        }
    };

    const searchInsert = () => {
        if (imageUrl.trim()) {
            insertImage(imageUrl, caption);
            return;
        }
        message.info('搜索能力需要配置图片搜索服务，请先粘贴图片 URL');
    };

    return {
        open,
        setOpen,
        tab,
        setTab,
        imageUrl,
        setImageUrl,
        caption,
        setCaption,
        prompt,
        setPrompt,
        loading,
        insertImage,
        createAiImage,
        searchInsert,
    };
}
