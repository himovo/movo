const { writeFile, rm } = require('node:fs/promises')
const { join } = require('node:path')
const { Arch } = require('builder-util')
const { ensureCuaHelperPermissions } = require('./sign-cua-helper.cjs')


/**
 * electron-builder does not create app-update.yml for a directory-only build.
 * MOVO signs and notarizes that directory before packaging it with
 * --prepackaged, so the updater configuration must be present before signing.
 */
module.exports = async function writeUpdateConfig(context) {
  const platform = context.electronPlatformName
  const arch = Arch[context.arch]
  if (!platform || !arch) {
    throw new Error(`Cannot determine update target (platform=${platform}, arch=${context.arch})`)
  }

  const baseUrl = (process.env.MOVO_UPDATE_BASE_URL || '').replace(/\/+$/, '')
  const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
  if (platform === 'darwin') {
    ensureCuaHelperPermissions(resourcesDir)
  }
  const configPath = join(resourcesDir, 'app-update.yml')
  if (!baseUrl) {
    await rm(configPath, { force: true })
    return
  }
  const content = [
    'provider: generic',
    `url: ${baseUrl}/${platform}/${arch}`,
    `updaterCacheDirName: ${context.packager.appInfo.updaterCacheDirName}`,
    '',
  ].join('\n')

  await writeFile(configPath, content, 'utf8')
}
