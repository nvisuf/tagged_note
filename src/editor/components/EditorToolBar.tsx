import React, { useEffect, useRef, useState } from 'react';
import { Editor } from '@tiptap/react';
import {
    List,
    Bold,
    Italic,
    Strikethrough,
    Underline,
    Code,
    FileCode2,
    Image as ImageIcon,
    Sigma,
} from 'lucide-react';
import { pasteHtmlBlockFromClipboard } from '../extensions/RawHtmlBlock';
import { uploadImageFile } from '../../services/asset-storage';
import { useAppStore } from '../../store/useAppStore';

interface EditorToolbarProps {
    editor: Editor | null;
    leadingActions?: React.ReactNode;
    extraActions?: React.ReactNode;
    className?: string;
}

export const Toolbar = ({ editor, leadingActions, extraActions, className }: EditorToolbarProps) => {
    const [pasteError, setPasteError] = useState<string | null>(null);
    const errorTimerRef = useRef<number | null>(null);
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

    const handleInsertInlineImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const targetFolderId = useAppStore.getState().editorImageUploadFolderId;
        const { src, mediaId } = await uploadImageFile(file, file.name, { targetFolderId });
        if (src) {
            editor
                .chain()
                .focus()
                .insertContent({ type: 'inlineImage', attrs: { src, alt: file.name, height: 32, mediaId } })
                .run();
        }
    };

    const hasInlineImage = Boolean(editor.schema.nodes.inlineImage);
    const hasInlineMath = Boolean(editor.schema.nodes.inlineMath);
    const hasTextStyle = Boolean(editor.schema.marks.textStyle);
    const currentFontFamily = (editor.getAttributes('textStyle').fontFamily as string) || '';
    const currentFontSize = (editor.getAttributes('textStyle').fontSize as string) || '';

    const handleInsertInlineMath = () => {
        const latex = window.prompt('输入行内 LaTeX 公式', 'x^2 + y^2 = z^2');
        if (!latex || !latex.trim()) return;
        editor.chain().focus().insertInlineMath({ latex: latex.trim() }).run();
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
            {leadingActions}

            {hasTextStyle && (
                <>
                    <select
                        title="字体"
                        aria-label="字体"
                        value={currentFontFamily}
                        onChange={(e) => {
                            const value = e.target.value;
                            if (!value) {
                                editor.chain().focus().unsetFontFamily().run();
                            } else {
                                editor.chain().focus().setFontFamily(value).run();
                            }
                        }}
                        className="h-7 px-1.5 rounded border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    >
                        <option value="">默认字体</option>
                        <option value="Microsoft YaHei, sans-serif">微软雅黑</option>
                        <option value="SimSun, serif">宋体</option>
                        <option value="KaiTi, serif">楷体</option>
                        <option value="SimHei, sans-serif">黑体</option>
                        <option value="sans-serif">无衬线</option>
                        <option value="serif">衬线</option>
                        <option value="monospace">等宽</option>
                    </select>
                    <select
                        title="字号"
                        aria-label="字号"
                        value={currentFontSize}
                        onChange={(e) => {
                            const value = e.target.value;
                            if (!value) {
                                editor.chain().focus().unsetFontSize().run();
                            } else {
                                editor.chain().focus().setFontSize(value).run();
                            }
                        }}
                        className="h-7 px-1.5 rounded border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    >
                        <option value="">默认</option>
                        <option value="12px">12px</option>
                        <option value="14px">14px</option>
                        <option value="16px">16px</option>
                        <option value="18px">18px</option>
                        <option value="20px">20px</option>
                        <option value="24px">24px</option>
                        <option value="28px">28px</option>
                        <option value="32px">32px</option>
                    </select>
                </>
            )}

            <div className="w-px h-4 bg-border mx-1" />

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

            <button
                type="button"
                onClick={() => editor.chain().focus().toggleBulletList().run()}
                className={`p-1.5 rounded hover:bg-accent text-xs ${editor.isActive('bulletList') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                    }`}
                title="无序列表 (- )"
            >
                <List className="w-4 h-4" />
            </button>

            <div className="w-px h-4 bg-border mx-1" />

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
