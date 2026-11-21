import { Editor } from '@tiptap/react';
import {
    Bold,
    Italic,
    Strikethrough,
    Underline,
    Code,
    Link,

} from 'lucide-react';

interface EditorToolbarProps {
    editor: Editor | null;
}

export const Toolbar = ({ editor }: EditorToolbarProps) => {
    if (!editor) {
        return null;
    }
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


        </div>
    );
}