import { Extension } from '@tiptap/core'
import Suggestion from '@tiptap/suggestion'
import type { Tag, TagPreset } from '../../types/domain'
import { getMatchedAlias, matchesPresetQuery, matchesTagQuery, normalizeTagSearchQuery } from '../../utils/tag-search'

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export type SuggestionItem =
  | { kind: 'tag'; tag: Tag; label: string; matchedAlias?: string | null }
  | { kind: 'preset'; preset: TagPreset; hostTag?: Tag; label: string; matchedAlias?: string | null }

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
          const q = normalizeTagSearchQuery(query)
          const tags = this.options.getTags()
          const presets = this.options.getPresets()
          const tagById = new Map(tags.map((t) => [t.id, t]))

          const presetItems: SuggestionItem[] = presets
            .filter((p) => matchesPresetQuery(p, q, tagById.get(p.tag_id)))
            .map((p) => {
              const nameHit = !q || p.name.toLowerCase().includes(q)
              return {
                kind: 'preset' as const,
                preset: p,
                hostTag: tagById.get(p.tag_id),
                label: p.name,
                matchedAlias: !nameHit ? getMatchedAlias(p.aliases, q) : null,
              }
            })

          const tagItems: SuggestionItem[] = tags
            .filter((t) => matchesTagQuery(t, q))
            .map((t) => {
              const nameHit = !q || t.name.toLowerCase().includes(q)
              return {
                kind: 'tag' as const,
                tag: t,
                label: t.name,
                matchedAlias: !nameHit ? getMatchedAlias(t.aliases, q) : null,
              }
            })

          return [...presetItems, ...tagItems].slice(0, 12)
        },
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).run()

          const { $from } = editor.state.selection
          let nearestNode = null
          for (let d = $from.depth; d >= 1; d--) {
            const candidate = $from.node(d)
            if (candidate.type.name === 'boxBlock') {
              nearestNode = candidate
              break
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
                      const aliasHint = item.matchedAlias
                        ? `<span class="text-[10px] text-muted-foreground shrink-0">(${escapeHtml(item.matchedAlias)})</span>`
                        : ''
                      return `
                        <div data-index="${idx}" class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded cursor-pointer text-xs transition-colors ${activeClass}">
                          <div class="flex items-center gap-1.5 truncate">
                            <span class="text-amber-500 shrink-0">${escapeHtml(item.preset.icon || '⚡')}</span>
                            <span class="truncate font-medium">#${escapeHtml(item.preset.name)}</span>
                            ${aliasHint}
                          </div>
                          <span class="text-[10px] text-muted-foreground shrink-0">${escapeHtml(item.hostTag?.name || '')}</span>
                        </div>
                      `
                    }
                    const tagAliasHint = item.matchedAlias
                      ? `<span class="text-[10px] text-muted-foreground shrink-0 ml-auto">别名: ${escapeHtml(item.matchedAlias)}</span>`
                      : ''
                    return `
                      <div data-index="${idx}" class="flex items-center gap-2 px-2.5 py-1.5 rounded cursor-pointer text-xs transition-colors ${activeClass}">
                        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${escapeHtml(item.tag.color || '#888')}"></span>
                        <span class="truncate">${item.tag.icon ? `${escapeHtml(item.tag.icon)} ` : ''}#${escapeHtml(item.tag.name)}</span>
                        ${tagAliasHint}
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

          const positionPopup = (coords?: DOMRect | null) => {
            if (coords && popup) {
              popup.style.left = `${coords.left}px`
              popup.style.top = `${coords.bottom + 6}px`
            }
          }

          return {
            onStart: (props) => {
              currentProps = props
              selectedIndex = 0
              popup = document.createElement('div')
              popup.className =
                'tiptap-tag-suggestion-popup fixed z-50 bg-popover text-popover-foreground border border-border rounded-lg shadow-lg w-60 text-sm overflow-hidden'
              document.body.appendChild(popup)
              positionPopup(props.clientRect?.())
              updatePopup()
            },
            onUpdate: (props) => {
              currentProps = props
              if (selectedIndex >= (props.items?.length || 0)) {
                selectedIndex = 0
              }
              positionPopup(props.clientRect?.())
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
