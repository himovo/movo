import { installEmptyBrowserFill } from './browser-empty-fill.mjs'
import { installPageTextWait } from './browser-text-wait.mjs'
import { installBrowserDialogLifecycle } from './browser-dialog-lifecycle.mjs'
import { installParentPageSelection } from './browser-page-selection.mjs'
import { pathToFileURL } from 'node:url'

const cliPath = process.argv.splice(2, 1)[0]
if (!cliPath) throw new Error('Missing embedded browser MCP entry')
const contextUrl = new URL('../McpContext.js', pathToFileURL(cliPath))
const { McpContext } = await import(contextUrl.href)
const { McpPage } = await import(new URL('../McpPage.js', pathToFileURL(cliPath)).href)
const { Locator } = await import(new URL('../third_party/index.js', pathToFileURL(cliPath)).href)
installEmptyBrowserFill(Locator)
installPageTextWait(McpPage, Locator)
installBrowserDialogLifecycle(McpPage)
installParentPageSelection(McpContext)
await import(pathToFileURL(cliPath).href)
