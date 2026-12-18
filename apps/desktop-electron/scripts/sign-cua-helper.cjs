const { chmodSync, existsSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

function ensureCuaHelperPermissions(resourcesDir) {
  const candidates = [
    join(resourcesDir, 'cua-helper', 'DSH Computer Use.app', 'Contents', 'MacOS', 'dsh-cua-native'),
  ]
  const binRoot = join(
    resourcesDir,
    'dsh-runtime-host',
    'node_modules',
    '@deepseek-ai',
    'dsh-cua-macos',
    'native',
    'bin',
  )
  if (existsSync(binRoot)) {
    for (const archEntry of readdirSync(binRoot, { withFileTypes: true })) {
      if (!archEntry.isDirectory()) continue
      const archPath = join(binRoot, archEntry.name)
      for (const digestEntry of readdirSync(archPath, { withFileTypes: true })) {
        if (!digestEntry.isDirectory()) continue
        candidates.push(
          join(
            archPath,
            digestEntry.name,
            'DSH Computer Use.app',
            'Contents',
            'MacOS',
            'dsh-cua-native',
          ),
        )
      }
    }
  }
  for (const executable of candidates) {
    if (existsSync(executable)) {
      chmodSync(executable, 0o755)
    }
  }
}

module.exports = { ensureCuaHelperPermissions }
