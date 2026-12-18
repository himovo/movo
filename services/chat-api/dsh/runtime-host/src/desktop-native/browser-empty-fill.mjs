const installed = new WeakSet()

// Puppeteer's short-text path clears the DOM before typing. Empty text skips
// typing altogether, so controlled inputs never receive input/change events.
// Keep its validation, frame routing, timeout, and abort handling; select its
// existing event-dispatching assignment path only for an empty string.
export function installEmptyBrowserFill(Locator) {
  if (installed.has(Locator)) return
  const fill = Locator.prototype.fill
  Locator.prototype.fill = function (value, options) {
    return fill.call(this, value, value === ''
      ? { ...options, typingThreshold: 0 }
      : options)
  }
  installed.add(Locator)
}
