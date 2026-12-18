export function installParentPageSelection(Context) {
const closePage = Context.prototype.closePage
Context.prototype.closePage = async function (pageId) {
  const closing = this.getPageById(pageId)
  const selected = this.getSelectedMcpPage() === closing
  const opener = selected ? closing.pptrPage.target().opener() : null
  const parent = opener && this.getPages().find(page => page.pptrPage.target() === opener)
  await closePage.call(this, pageId)
  if (parent && !parent.pptrPage.isClosed()) {
    this.selectPage(parent)
    await parent.pptrPage.bringToFront()
  }
}
}
