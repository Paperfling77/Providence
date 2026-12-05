import { Mark, mergeAttributes } from '@tiptap/core'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    entryLink: {
      setEntryLink: (id: string) => ReturnType
      unsetEntryLink: () => ReturnType
    }
  }
}

/**
 * Links your own wording to another entry ("the largest island" → Seapoint).
 * Unlike an @mention, the text stays exactly as written when the target is renamed.
 * The store counts these as references, so they show under "Referenced by".
 */
export const EntryLink = Mark.create({
  name: 'entryLink',
  inclusive: false, // typing right after a link doesn't extend it
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-entry-id'),
        renderHTML: (attrs) => ({ 'data-entry-id': attrs.id }),
      },
    }
  },
  parseHTML: () => [{ tag: 'a[data-entry-id]' }],
  renderHTML: ({ HTMLAttributes }) => ['a', mergeAttributes(HTMLAttributes, { class: 'entry-link' }), 0],
  addCommands() {
    return {
      setEntryLink:
        (id) =>
        ({ commands }) =>
          commands.setMark(this.name, { id }),
      unsetEntryLink:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
    }
  },
})
