// A locator timeout is not a page lifetime: abort polling as soon as its
// explicit target closes, rather than holding the MCP request until timeout.
export function installPageTextWait(Page, Locator) {
  Page.prototype.waitForTextOnPage = async function (texts, timeout) {
    const page = this.pptrPage
    if (page.isClosed()) throw new Error('Browser target closed')
    const controller = new AbortController()
    const onClose = () => controller.abort(new Error('Browser target closed'))
    page.once('close', onClose)
    try {
      let locator = Locator.race(page.frames().flatMap(frame => texts.flatMap(text => [
        frame.locator(`aria/${text}`), frame.locator(`text/${text}`),
      ])))
      if (timeout) locator = locator.setTimeout(timeout)
      return await locator.wait({ signal: controller.signal })
    } finally {
      page.off('close', onClose)
    }
  }
}
