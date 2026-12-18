// Electron may close a dialog independently of the automation client. Do not
// offer that stale dialog to a handler that swallows already-handled errors.
export function installBrowserDialogLifecycle(Page) {
  const states = new WeakMap()
  const init = Page.prototype.init
  const getDialog = Page.prototype.getDialog
  const dispose = Page.prototype.dispose
  Page.prototype.init = async function (...args) {
    await init.apply(this, args)
    if (states.has(this)) return
    const client = this.pptrPage._client()
    const state = { closed: false, cleanup: () => {} }
    const opened = () => { state.closed = false }
    const closed = () => { state.closed = true }
    client.on('Page.javascriptDialogOpening', opened)
    client.on('Page.javascriptDialogClosed', closed)
    state.cleanup = () => {
      client.off('Page.javascriptDialogOpening', opened)
      client.off('Page.javascriptDialogClosed', closed)
    }
    states.set(this, state)
  }
  Page.prototype.getDialog = function () {
    return states.get(this)?.closed ? undefined : getDialog.call(this)
  }
  Page.prototype.dispose = function (...args) {
    states.get(this)?.cleanup()
    states.delete(this)
    return dispose.apply(this, args)
  }
}
