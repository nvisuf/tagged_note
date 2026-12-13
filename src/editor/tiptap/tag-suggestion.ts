import { Extension } from '@tiptap/core'
import Suggestion from '@tiptap/suggestion'
import { findNearestBlockContainer } from './commands'
import type { Tag, TagPreset } from '../../types/domain'

export type SuggestionItem =
  | { kind: 'tag'; tag: Tag; label: string }
  | { kind: 'preset'; preset: TagPreset; hostTag?: Tag; label: string }

export interface TagSuggestionOptions {
  getTags: () => Tag[]
  getPresets: () => TagPreset[]
  onSelectTag?: (tag: Tag, blockId: string) => void
  onSelectPreset?: (preset: TagPreset, blockId: string) => void
}

export const TagSuggestion = Extension.create<TagSuggestionOptions>({
  name: 'tagSuggestion',

  addOptions() {
    return {
      getTags: () => [],
      getPresets: () => [],
      onSelectTag: undefined,
      onSelectPreset: undefined,
    }
  },

  addProseMirrorPlugins() {
    return [
      Suggestion<SuggestionItem>({
        editor: this.editor,
        char: '#',
        items: ({ query }) => {
          const q = query.trim().toLowerCase()
          const tags = this.options.getTags()
          const presets = this.options.getPresets()

          const presetItems: SuggestionItem[] = presets
            .filter((p) => {
              if (!q) return true
              const host = tags.find((t) => t.id === p.tag_id)
              return (
                p.name.toLowerCase().includes(q) ||
                (host && host.name.toLowerCase().includes(q))
              )
            })
            .map((p) => ({
              kind: 'preset',
              preset: p,
              hostTag: tags.find((t) => t.id === p.tag_id),
              label: p.name,
            }))

          const tagItems: SuggestionItem[] = tags
            .filter((t) => !q || t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q))
            .map((t) => ({
              kind: 'tag',
              tag: t,
              label: t.name,
            }))

          return [...presetItems, ...tagItems].slice(0, 12)
        },
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).run()

          const { $from } = editor.state.selection
          let nearestNode = findNearestBlockContainer($from)?.node ?? null
          if (!nearestNode) {
            for (let d = $from.depth; d >= 1; d--) {
              const candidate = $from.node(d)
              if (candidate.type.name === 'boxBlock') {
                nearestNode = candidate
                break
              }
            }
          }
          if (nearestNode) {
            const blockId = nearestNode.attrs.blockId as string
            if (!blockId) return

            if (props.kind === 'preset') {
              this.options.onSelectPreset?.(props.preset, blockId)
            } else {
              this.options.onSelectTag?.(props.tag, blockId)
            }
          }
        },
        render: () => {
          let popup: HTMLDivElement | null = null
          let selectedIndex = 0
          let currentProps: any = null

          const updatePopup = () => {
            if (!popup || !currentProps) return
            const items = (currentProps.items || []) as SuggestionItem[]
            if (items.length === 0) {
              popup.innerHTML = `<div class="px-3 py-2 text-xs text-muted-foreground">未找到匹配的标签或预设</div>`
              return
            }

            popup.innerHTML = `
              <div class="p-1 max-h-56 overflow-y-auto">
                <div class="px-2 py-1 text-[11px] font-semibold text-muted-foreground border-b border-border/50 mb-1">
                  选择标签或预设打标到当前 Block
                </div>
                ${items
                  .map((item, idx) => {
                    const activeClass =
                      idx === selectedIndex ? 'bg-accent text-accent-foreground font-medium' : 'hover:bg-muted/60'
                    if (item.kind === 'preset') {
                      return `
                        <div data-index="${idx}" class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded cursor-pointer text-xs transition-colors ${activeClass}">
                          <div class="flex items-center gap-1.5 truncate">
                            <span class="text-amber-500 shrink-0">${item.preset.icon || '⚡'}</span>
                            <span class="truncate font-medium">#${item.preset.name}</span>
                          </div>
                          <span class="text-[10px] text-muted-foreground shrink-0">${item.hostTag?.name || ''}</span>
                        </div>
                      `
                    }
                    return `
                      <div data-index="${idx}" class="flex items-center gap-2 px-2.5 py-1.5 rounded cursor-pointer text-xs transition-colors ${activeClass}">
                        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${item.tag.color || '#888'}"></span>
                        <span class="truncate">${item.tag.icon ? `${item.tag.icon} ` : ''}#${item.tag.name}</span>
                      </div>
                    `
                  })
                  .join('')}
              </div>
            `

            const itemEls = popup.querySelectorAll('[data-index]')
            itemEls.forEach((el) => {
              el.addEventListener('mousedown', (e) => {
                e.preventDefault()
                const idx = Number(el.getAttribute('data-index'))
                if (currentProps?.items[idx]) {
                  currentProps.command(currentProps.items[idx])
                }
              })
            })
          }

          return {
            onStart: (props) => {
              currentProps = props
              selectedIndex = 0
              popup = document.createElement('div')
              popup.className =
                'tiptap-tag-suggestion-popup fixed z-50 bg-popover text-popover-foreground border border-border rounded-lg shadow-lg w-60 text-sm overflow-hidden'
              document.body.appendChild(popup)

              const coords = props.clientRect?.()
              if (coords) {
                popup.style.left = `${coords.left}px`
                popup.style.top = `${coords.bottom + 6}px`
              }
              updatePopup()
            },
            onUpdate: (props) => {
              currentProps = props
              if (selectedIndex >= (props.items?.length || 0)) {
                selectedIndex = 0
              }
              const coords = props.clientRect?.()
              if (coords && popup) {
                popup.style.left = `${coords.left}px`
                popup.style.top = `${coords.bottom + 6}px`
              }
              updatePopup()
            },
            onKeyDown: ({ event }) => {
              if (!currentProps?.items?.length) return false
              if (event.key === 'ArrowUp') {
                selectedIndex = (selectedIndex + currentProps.items.length - 1) % currentProps.items.length
                updatePopup()
                return true
              }
              if (event.key === 'ArrowDown') {
                selectedIndex = (selectedIndex + 1) % currentProps.items.length
                updatePopup()
                return true
              }
              if (event.key === 'Enter') {
                if (currentProps.items[selectedIndex]) {
                  currentProps.command(currentProps.items[selectedIndex])
                  return true
                }
              }
              if (event.key === 'Escape') {
                popup?.remove()
                popup = null
                return true
              }
              return false
            },
            onExit: () => {
              popup?.remove()
              popup = null
            },
          }
        },
      }),
    ]
  },
})
