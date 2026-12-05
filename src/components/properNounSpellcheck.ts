import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

// A word starting with a capital letter (Unicode-aware), e.g. "Seapoint", "Kael's", "Al-Tharim".
const CAPITALIZED = /\p{Lu}[\p{L}\p{M}\p{N}'’-]*/gu

function build(doc: PMNode) {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return
    for (const m of node.text.matchAll(CAPITALIZED)) {
      const from = pos + m.index
      decos.push(Decoration.inline(from, from + m[0].length, { spellcheck: 'false' }))
    }
  })
  return DecorationSet.create(doc, decos)
}

/**
 * Turns off the spell checker for capitalised words. Worldbuilding is full of invented names, and
 * a capital letter is the best cheap signal that a word is a name rather than a typo.
 */
export const ProperNounSpellcheck = Extension.create({
  name: 'properNounSpellcheck',
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('properNounSpellcheck')
    return [
      new Plugin({
        key,
        state: {
          init: (_, state) => build(state.doc),
          apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ]
  },
})
