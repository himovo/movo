// Internal file routes belong to MOVO's authenticated document and image tools.
export function checkBrowserTarget(name, args) {
  if (!['navigate_page', 'new_page'].includes(name) || typeof args?.url !== 'string') return
  const url = URL.parse(args.url, 'https://movo.invalid/')
  if (!url) return
  const path = decodeURIComponent(url.pathname).replace(/\\/g, '/')
  if (/^\/(?:askai-api\/)?api\/files\//i.test(path)) {
    throw new Error('Pass the MOVO object_path to the matching document or image tool instead of opening an internal artifact')
  }
}
