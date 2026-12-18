# Independent desktop builds

Run commands from `apps/desktop-electron`. Use Node.js 24.9+ and install dependencies
with `npm ci`. UI dependencies are installed separately in `apps/user-web`.
No AskAI checkout, official account, or official certificate is required.

```sh
npm run typecheck
npm test
npm run build:mac:arm64
npm run build:mac:x64
npm run build:win:x64
npm run build:win:arm64
```

Use `npm run build -- --linux` for Linux or pass electron-builder options to
`npm run build -- ...` to select your own packaging target. Build and test on
the target OS, especially for native dependencies. Build outputs go to `release/`.
The source commit and version are recorded in `desktop-release.json` for backend
compatibility checks. Server builds never invoke these commands.

By default macOS signing identity discovery is disabled, the identity is null,
notarization is off, and no update feed is embedded. Local unsigned builds may
require explicit OS approval to open. This repository supplies no official
identity or credentials, and building does not publish any artifacts.

If you choose to sign a macOS build, explicitly set `MOVO_MAC_SIGNING_IDENTITY`
to your own installed identity. For optional notarization set `MOVO_NOTARIZE=true`
and `MOVO_NOTARY_PROFILE` to your own `notarytool` Keychain profile. For other
platforms configure your own signing credentials through electron-builder.
Do not commit credentials, certificates, private keys, logs, or release artifacts.

You may choose your packaging and distribution method. All builds remain subject
to the MOVO license: MOVO logos and copyright notices must not be removed,
obscured, replaced, or modified. Custom signing does not authorize rebranding.

On macOS `npm run icons` regenerates assets from the repository MOVO logo.
