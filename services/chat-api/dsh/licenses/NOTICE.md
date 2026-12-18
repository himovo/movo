# DSH dependency evidence

- Upstream: <https://github.com/deepseek-ai/deepseek-harness>
- Reviewed source commit: `3c8592f5417a5cb74e52832ac656260f3a3b58ee`
- Reviewed source root version: `0.3.0-rc.2`
- Approved npm release train: `0.3.0-rc.2`
- License: MIT; vendored text is in `DEEPSEEK-HARNESS-MIT.txt`
- Upstream `THIRD_PARTY_NOTICES.md` SHA256 at the reviewed commit:
  `bfec7ef19267a374b551bdc66cdc8797d3eb8f887a1d75b91c4887657d55ed50`

The exact direct artifacts, registry integrity values and license evidence are
recorded in `../versions.lock`. The complete installed `pnpm-lock.yaml`
dependency graph is represented by the checked-in CycloneDX inventory at
`../sbom.cdx.json`.

The npm `0.3.0-rc.2` metadata does not publish a verified source mapping.
MOVO therefore treats the npm integrity hash as the deployable artifact
identity and the Git commit as a separate reviewed-source baseline. They must
not be claimed as a verified source/binary correspondence without new upstream
evidence.
