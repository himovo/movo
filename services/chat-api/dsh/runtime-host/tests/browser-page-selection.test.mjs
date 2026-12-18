import test from 'node:test'
import assert from 'node:assert/strict'
import { installParentPageSelection } from '../src/desktop-native/browser-page-selection.mjs'

test('closing selected popup restores opener, not first page; background close preserves selection', async () => {
  const target = {}
  const page = (opener = null) => ({ pptrPage: { target: () => opener ? { opener: () => opener } : target, isClosed: () => false, bringToFront: async () => {} } })
  const blank = page(), parent = page(), child = page(target)
  class Context {
    pages = [blank, parent, child]
    selected = child
    getPageById(id) { return this.pages[id] }
    getSelectedMcpPage() { return this.selected }
    getPages() { return this.pages }
    selectPage(page) { this.selected = page }
    async closePage(id) { this.pages.splice(id, 1) }
  }
  // Give the parent a unique target identity.
  blank.pptrPage.target = () => ({})
  installParentPageSelection(Context)
  const ctx = new Context()
  await ctx.closePage(2)
  assert.equal(ctx.selected, parent)
  const background = new Context()
  background.selected = parent
  await background.closePage(2)
  assert.equal(background.selected, parent)
})
