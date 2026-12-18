# Optional update distribution

Self-built desktop applications have automatic updates disabled by default.
They do not use MOVO's official update service or publishing credentials.

To opt into your own updater, set `MOVO_UPDATE_BASE_URL` to your HTTPS update
base URL while building. It is written to `desktop-release.json` and
`app-update.yml` before signing. Publish compatible electron-updater metadata
and artifacts under `{base}/{platform}/{arch}`; release compatibility metadata
uses `desktop-release-{version}.json`. Publish artifacts before update metadata.
The application reads the embedded base URL at runtime, so launching it without
build environment variables does not change the selected update channel.

Users choose and operate their own distribution, signing, and update systems.
The repository supplies no official publishing identity or credentials. The
MOVO logo and copyright requirements continue to apply to every package.
