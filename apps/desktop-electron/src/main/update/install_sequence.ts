/** Windows must launch the installer before shutdown tears down the update UI. */
export async function launchDownloadedUpdate(
  platform: NodeJS.Platform,
  prepareForInstall: () => Promise<void>,
  launchInstaller: () => void,
  installerFailed: () => boolean,
): Promise<boolean> {
  if (platform !== 'win32') await prepareForInstall()
  launchInstaller()
  return !installerFailed()
}
