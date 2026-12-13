import { useEffect, useRef, useState } from 'react';
import { Editor } from '@tiptap/react';
import {
    Bold,
    Italic,
    Strikethrough,
    Underline,
    Code,
    Link,
    FileCode2,
} from 'lucide-react';
import { pasteHtmlBlockFromClipboard } from './RawHtmlBlock';

interface EditorToolbarProps {
    editor: Editor | null;
}

export const Toolbar = ({ editor }: EditorToolbarProps) => {
    const [pasteError, setPasteError] = useState<string | null>(null);
    const errorTimerRef = useRef<number | null>(null);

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
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 p-1.5 bg-card border border-border rounded-lg shadow-sm">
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

            <button
                type="button"
                onClick={() => void handlePasteHtml()}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
                title="粘贴为独立 HTML 块 (Ctrl+Shift+H)"
            >
                <FileCode2 className="w-4 h-4" />
                <span>粘贴 HTML</span>
            </button>

            {pasteError && (
                <span className="ml-2 text-xs text-destructive">{pasteError}</span>
            )}
        </div>
    );
}