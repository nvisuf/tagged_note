import React, { useEffect, useRef, useState } from 'react';
import { Editor } from '@tiptap/react';
import {
    Bold,
    Italic,
    Strikethrough,
    Underline,
    Code,
    FileCode2,
    Image as ImageIcon,
    Sigma,
} from 'lucide-react';
import { pasteHtmlBlockFromClipboard } from './RawHtmlBlock';

interface EditorToolbarProps {
    editor: Editor | null;
    extraActions?: React.ReactNode;
    className?: string;
}

export const Toolbar = ({ editor, extraActions, className }: EditorToolbarProps) => {
    const [pasteError, setPasteError] = useState<string | null>(null);
    const errorTimerRef = useRef<number | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const inlineFileInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        return () => {
            if (errorTimerRef.current !== null) {
                window.clearTimeout(errorTimerRef.current);
            }
        };
    }, []);

    if (!editor) {
        return null;
    }

    const handleInsertImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const src = typeof reader.result === 'string' ? reader.result : '';
            if (src) {
                editor
                    .chain()
                    .focus()
                    .insertContent({ type: 'image', attrs: { src, alt: file.name } })
                    .run();
            }
        };
        reader.readAsDataURL(file);
        e.target.value = '';
    };

    const handleInsertInlineImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const src = typeof reader.result === 'string' ? reader.result : '';
            if (src) {
                editor
                    .chain()
                    .focus()
                    .insertContent({ type: 'inlineImage', attrs: { src, alt: file.name, height: 32 } })
                    .run();
            }
        };
        reader.readAsDataURL(file);
        e.target.value = '';
    };

    const hasInlineImage = Boolean(editor.schema.nodes.inlineImage);
    const hasInlineMath = Boolean(editor.schema.nodes.inlineMath);
    const hasBlockMath = Boolean(editor.schema.nodes.blockMath);

    const handleInsertInlineMath = () => {
        const latex = window.prompt('输入行内 LaTeX 公式', 'x^2 + y^2 = z^2');
        if (!latex || !latex.trim()) return;
        editor.chain().focus().insertInlineMath({ latex: latex.trim() }).run();
    };

    const handleInsertBlockMath = () => {
        const latex = window.prompt('输入块级 LaTeX 公式', '\\sum_{i=1}^{n} x_i = X');
        if (!latex || !latex.trim()) return;
        editor.chain().focus().insertBlockMath({ latex: latex.trim() }).run();
    };

    const handlePasteHtml = async () => {
        const result = await pasteHtmlBlockFromClipboard(editor);
        if (!result.ok && result.reason) {
            setPasteError(result.reason);
            if (errorTimerRef.current !== null) {
                window.clearTimeout(errorTimerRef.current);
            }
            errorTimerRef.current = window.setTimeout(() => {
                setPasteError(null);
                errorTimerRef.current = null;
            }, 2500);
        } else {
            setPasteError(null);
        }
    };

    return (
        <div className={className ?? "sticky top-0 z-10 flex flex-wrap items-center gap-1 p-1.5 bg-card border border-border rounded-lg shadow-sm"}>
            <button
                type="button"
                onClick={() => editor.chain().focus().toggleBold().run()}
                className={`p-1.5 rounded hover:bg-accent text-xs ${editor.isActive('bold') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                    }`}
                title="加粗 (Ctrl+B)"
            >
                <Bold className="w-4 h-4" />
            </button>
            <button
                type="button"
                onClick={() => editor.chain().focus().toggleItalic().run()}
                className={`p-1.5 rounded hover:bg-accent text-xs ${editor.isActive('italic') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                    }`}
                title="斜体 (Ctrl+I)"
            >
                <Italic className="w-4 h-4" />
            </button>
            <button
                type="button"
                onClick={() => editor.chain().focus().toggleStrike().run()}
                className={`p-1.5 rounded hover:bg-accent text-xs ${editor.isActive('strike') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                    }`}
                title="删除线"
            >
                <Strikethrough className="w-4 h-4" />
            </button>
            <button
                type="button"
                onClick={() => editor.chain().focus().toggleUnderline().run()}
                className={`p-1.5 rounded hover:bg-accent text-xs ${editor.isActive('Underline') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                    }`}
                title="下划线"
            >
                <Underline className="w-4 h-4" />
            </button>

            <button
                type="button"
                onClick={() => editor.chain().focus().toggleCode().run()}
                className={`p-1.5 rounded hover:bg-accent text-xs ${editor.isActive('code') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                    }`}
                title="行内代码"
            >
                <Code className="w-4 h-4 text-amber-500" />
            </button>

            <div className="w-px h-4 bg-border mx-1" />

            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleInsertImageFile}
            />
            <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
                title="插入图片"
            >
                <ImageIcon className="w-4 h-4 text-sky-500" />
                <span>插入图片</span>
            </button>

            {hasInlineImage && (
                <>
                    <input
                        ref={inlineFileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleInsertInlineImageFile}
                    />
                    <button
                        type="button"
                        onClick={() => inlineFileInputRef.current?.click()}
                        className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
                        title="在当前光标行内插入图片"
                    >
                        <ImageIcon className="w-4 h-4 text-emerald-500" />
                        <span>行内图</span>
                    </button>
                </>
            )}

            {hasInlineMath && (
                <button
                    type="button"
                    onClick={handleInsertInlineMath}
                    className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
                    title="插入行内公式 (或输入 $$公式$$)"
                >
                    <Sigma className="w-4 h-4 text-violet-500" />
                    <span>行内公式</span>
                </button>
            )}

            {hasBlockMath && (
                <button
                    type="button"
                    onClick={handleInsertBlockMath}
                    className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
                    title="插入块级公式 (或输入 $$$公式$$$)"
                >
                    <Sigma className="w-4 h-4 text-fuchsia-500" />
                    <span>块公式</span>
                </button>
            )}

            <button
                type="button"
                onClick={() => void handlePasteHtml()}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
                title="粘贴为独立 HTML 块 (Ctrl+Shift+H)"
            >
                <FileCode2 className="w-4 h-4" />
                <span>粘贴 HTML</span>
            </button>

            {extraActions}

            {pasteError && (
                <span className="ml-2 text-xs text-destructive">{pasteError}</span>
            )}
        </div>
    );
}