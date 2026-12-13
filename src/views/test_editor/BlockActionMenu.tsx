import { useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export function BlockActionMenu({
    editor, pos, }: {
        editor: Editor
        pos: number | null
    }) {
    const [open, setOpen] = useState(false)
    const [lockedPos, setLockedPos] = useState<number | null>(null)
    const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
    const wasOpenOnPointerDownRef = useRef(false)

    const DRAG_THRESHOLD_PX = 5

    const handleOpenChange = (nextOpen: boolean) => {
        setOpen(nextOpen)
        editor.commands.setMeta('lockDragHandle', nextOpen)
        if (nextOpen && pos != null && pos >= 0) {
            setLockedPos(pos)
        }
    }

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return
        // 不调用 e.preventDefault()，否则浏览器会阻止 mousedown / HTML5 dragstart
        pointerStartRef.current = { x: e.clientX, y: e.clientY }
        wasOpenOnPointerDownRef.current = open
    }

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!pointerStartRef.current) return
        const { x, y } = pointerStartRef.current
        pointerStartRef.current = null
        if (Math.hypot(e.clientX - x, e.clientY - y) <= DRAG_THRESHOLD_PX) {
            if (!wasOpenOnPointerDownRef.current) {
                handleOpenChange(true)
            }
        }
    }

    const handlePointerCancel = () => {
        pointerStartRef.current = null
    }

    const handleDragStart = () => {
        pointerStartRef.current = null
        if (open) {
            handleOpenChange(false)
        }
    }

    const runAtBlock = (fn: () => void, options?: { keepBlockquote?: boolean }) => {
        const targetPos = lockedPos ?? pos
        if (targetPos == null || targetPos < 0) return
        editor.chain().focus().setTextSelection(targetPos + 1).run()

        // 如果是列表项，使用专用的 liftListItem 将其逐层脱离列表
        let maxDepth = 10
        while (
            maxDepth-- > 0 &&
            (editor.commands.liftListItem('listItem') || editor.commands.liftListItem('taskItem'))
        ) {
            // 循环直到完全脱离列表
        }

        if (!options?.keepBlockquote && editor.isActive('blockquote')) {
            editor.commands.lift('blockquote')
        }

        fn()
        editor.commands.setMeta('lockDragHandle', false)
    }
    return (
        <div className="relative">
            <div
                className="custom-drag-handle"
                onPointerDown={handlePointerDown}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onDragStart={handleDragStart}
            />
            <DropdownMenu modal={false} open={open} onOpenChange={handleOpenChange}>
                <DropdownMenuTrigger asChild>
                    <span className="pointer-events-none absolute inset-0" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="right" contentEditable={false}>
                    <DropdownMenuSub>
                        <DropdownMenuSubTrigger>转换为</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().setParagraph().run())}>
                                正文 (Text)
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().setHeading({ level: 1 }).run())}>
                                标题 1 (H1)
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().setHeading({ level: 2 }).run())}>
                                标题 2 (H2)
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleBulletList().run())}>
                                无序列表
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleOrderedList().run())}>
                                有序列表
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleTaskList().run())}>
                                待办清单 (Check list)
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleBlockquote().run(), { keepBlockquote: true })}>
                                引用块
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleCodeBlock().run())}>
                                代码块
                            </DropdownMenuItem>
                        </DropdownMenuSubContent>
                    </DropdownMenuSub>
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    )
}





