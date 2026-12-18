const koffi = require(process.argv[2])

const kernel32 = koffi.load('kernel32.dll')
const user32 = koffi.load('user32.dll')
const getConsoleWindow = kernel32.func('void* GetConsoleWindow()')
const isWindowVisible = user32.func('int IsWindowVisible(void*)')
const window = getConsoleWindow()
const result = JSON.stringify({ attached: window !== null, visible: window !== null && Boolean(isWindowVisible(window)) })

if (process.argv[3]) require('node:fs').writeFileSync(process.argv[3], result)
else process.stdout.write(result)
