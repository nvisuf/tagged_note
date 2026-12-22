import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'

export const imeInputRuleFixPluginKey = new PluginKey<{ skipNext: boolean }>('imeInputRuleFix')

const SKIP_METAS = [
  'inputRule',
  'imeInputRuleRetry',
  'blockMetadataTimestampUpdate',
  'history$',
  'paste',
  'fromPeerSync',
  'fromSyncGroup',
  'isInitialDocLoad',
] as const

/**
 * Fixes the ProseMirror / Tiptap Chinese IME race condition:
 * - `prosemirror-view`'s DOMObserver flushes committed IME text ~20ms after `compositionend`.
 * - `@tiptap/core`'s `inputRulesPlugin` runs at `setTimeout(..., 0)` on `compositionend`,
 *   often before the committed trigger character (` `, `$`, etc.) exists in `view.state.doc`.
 *
 * This plugin re-runs Tiptap's `applyInputRules` once the document receives the flushed IME
 * insertion (and adds a 35ms fallback timer after `compositionend`), without affecting
 * normal typing, deletion, undo/redo, paste, or peer-synced updates.
 */
export const ImeInputRuleFix = Extension.create({
  name: 'imeInputRuleFix',
  priority: 1000,

  addProseMirrorPlugins() {
    let imeWindowUntil = 0
    let lastTriggeredDoc: ProseMirrorNode | null = null
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null

    const clearTimer = () => {
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer)
        fallbackTimer = null
      }
    }

    const triggerInputRulesIfEligible = (view: EditorView) => {
      if (view.isDestroyed || view.composing) return
      const { selection, doc } = view.state
      if (!(selection instanceof TextSelection) || !selection.$cursor) return
      if (doc === lastTriggeredDoc) return
      lastTriggeredDoc = doc

      // Invoke Tiptap inputRulesPlugin compositionend callbacks directly instead of:
      // 1) dispatching `applyInputRules` meta (which captures a static `from` and throws
      //    RangeError when an earlier rule shrinks the doc, e.g. paragraph -> blockMath), or
      // 2) dispatching a fake DOM `compositionend` event (which would trigger unrelated IME guards).
      const dummyEvent = new Event('compositionend') as CompositionEvent
      for (const p of view.state.plugins) {
        if (p === plugin) continue
        if (typeof p.props.handleTextInput !== 'function') continue
        const onCompositionEnd = p.props.handleDOMEvents?.compositionend
        if (typeof onCompositionEnd === 'function') {
          onCompositionEnd.call(p, view, dummyEvent)
        }
      }
    }

    const plugin = new Plugin<{ skipNext: boolean }>({
      key: imeInputRuleFixPluginKey,
      state: {
        init: () => ({ skipNext: false }),
        apply(tr) {
          const skipNext = SKIP_METAS.some((key) => Boolean(tr.getMeta(key)))
          return { skipNext }
        },
      },
      props: {
        handleDOMEvents: {
          keydown(_view, event) {
            if (event.isComposing || event.keyCode === 229) {
              imeWindowUntil = Date.now() + 180
            }
            return false
          },
          compositionstart() {
            imeWindowUntil = Date.now() + 5000
            clearTimer()
            return false
          },
          compositionend(view) {
            imeWindowUntil = Date.now() + 180
            clearTimer()
            fallbackTimer = setTimeout(() => {
              fallbackTimer = null
              triggerInputRulesIfEligible(view)
            }, 35)
            return false
          },
        },
      },
      view() {
        return {
          update(view, prevState) {
            if (view.composing) return
            if (view.state.doc === prevState.doc) return
            if (Date.now() > imeWindowUntil) return
            if (view.state.doc.content.size <= prevState.doc.content.size) return
            const pluginState = imeInputRuleFixPluginKey.getState(view.state)
            if (pluginState?.skipNext) return

            clearTimer()
            fallbackTimer = setTimeout(() => {
              fallbackTimer = null
              triggerInputRulesIfEligible(view)
            }, 0)
          },
          destroy() {
            clearTimer()
          },
        }
      },
    })

    return [plugin]
  },
})
