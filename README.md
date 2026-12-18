<p align="center">
  <img src="apps/user-web/public/movo-logo.png" alt="MOVO" width="160">
</p>

<h1 align="center">MOVO Community Edition</h1>

<p align="center">
  <strong>A self-hosted enterprise Agent platform built on DeepSeek Harness (DSH).</strong>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="#start-in-5-minutes"><strong>Quick Start</strong></a> ·
  <a href="#product-demo"><strong>Watch Demo (04:15)</strong></a> ·
  <a href="https://www.himovo.com/en/guide/introduction.html"><strong>Documentation</strong></a> ·
  <a href="https://www.himovo.com/en/"><strong>Website</strong></a> ·
  <a href="https://github.com/himovo/movo/releases/latest"><strong>Releases</strong></a>
</p>

<p align="center">
  <a href="https://github.com/himovo/movo"><img src="https://img.shields.io/github/stars/himovo/movo?style=social" alt="GitHub Stars"></a>
  <a href="https://www.himovo.com/en/"><img src="https://img.shields.io/badge/Runtime-DSH%20Native-1768e5" alt="DSH Native"></a>
  <a href="#start-in-5-minutes"><img src="https://img.shields.io/badge/Deploy-Docker%20Compose-0f58c7" alt="Docker Self-Hosted"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MOVO%20Community-2ea043" alt="MOVO Community License"></a>
  <a href="https://linux.do"><img src="https://shorturl.at/ggSqS" alt="LINUX DO"></a>
</p>

<p align="center">
  <sub>If MOVO is useful to you, click <strong>Star</strong> in the upper-right corner to support the project.</sub>
</p>

---

MOVO brings DSH Agents from development experiments into enterprise production. It combines the DSH Runtime, Skills, Tools and MCP ecosystem with a deployable user workspace, tri-engine enterprise knowledge, identity and access control, administration, governance and file delivery.

> **In one sentence:** DSH runs the Agent; MOVO brings the Agent into enterprise production.

<p align="center">
  <img src="assets/dsh-movo-responsibilities-en.png" alt="How DeepSeek Harness and MOVO divide responsibilities" width="780">
</p>

This repository contains the self-hosted **MOVO Community Edition**.

---

## Product Demo

Watch the 4-minute walkthrough to see MOVO in action—from one-sentence complex task delivery and private model governance to tri-engine enterprise knowledge:

<!-- To enable native inline video playback inside GitHub README, drag the MP4 into any GitHub Issue/PR comment box and replace the clickable poster block below with the generated https://github.com/user-attachments/assets/<id> URL on its own line. -->
<p align="center">
  <a href="https://www.himovo.com/en/#product-video" target="_blank" rel="noopener">
    <img src="assets/movo-demo-video-poster.png" alt="Watch the MOVO 4-minute product walkthrough (1080P HD)" width="820">
  </a>
</p>

<p align="center">
  <a href="https://www.himovo.com/en/#product-video"><strong>▶ Play on MOVO Website (1080P HD · 04:15)</strong></a> ·
  <a href="https://www.himovo.com/videos/movo-v4-cn.mp4"><strong>Direct MP4 Stream</strong></a>
</p>

| Highlight | What you will see |
| --- | --- |
| **01 · End-to-End Task Delivery** | Hand over deep research, editable PPT/document generation and scheduled tasks in a single prompt. |
| **02 · Private Models & Access Control** | Connect private LLM endpoints with fine-grained department, role and user permissions. |
| **03 · Tri-Engine Enterprise Knowledge** | Combine **RAG**, **LLM Wiki** and **Knowledge Graph** for grounded, traceable answers. |

---

## Start in 5 Minutes

With **Git** and **Docker Desktop** (or Docker Engine with Docker Compose v2) installed:

```bash
git clone https://github.com/himovo/movo.git
cd movo
chmod +x movo
./movo up
```

Then open the first-run setup wizard in your browser:

```text
http://localhost:3000/admin/setup
```

The launcher pulls the official prebuilt images, waits for services to become healthy and prints the setup address. No `.env` file or local image build is required. Windows users should run MOVO inside an Ubuntu WSL 2 distribution; see the [online quick-start guide](https://www.himovo.com/en/guide/getting-started.html).

<details>
<summary><strong>Mainland China mirror (<code>--mirror cn</code>) &amp; image registry notes</strong></summary>

For users in mainland China, use `./movo --mirror cn up` to pull both MOVO and its MongoDB, Redis, Weaviate and Alpine images from the public Beijing ACR mirror. The default `./movo up` continues to use GHCR and Docker Hub. Mirror selection is explicit rather than inferred from language or IP address; no `.env` changes are required. Use the same flag with `update` when upgrading. The China mirror supports `linux/amd64` and `linux/arm64`; Docker selects the matching image for the host. Source builds remain `./movo up --build` without a mirror flag.

If `.env` pins `MOVO_VERSION`, the same tag must exist in the selected registry. The China mirror initially publishes `latest` and the immutable `candidate-<commit SHA>` tag; it does not automatically contain every GHCR release tag. Back up your data before switching an existing deployment between registries.

</details>

> Got MOVO running? Please click **Star** in the upper-right corner—it helps more developers discover the project.

---

## Why MOVO

Running an Agent demo is very different from operating an Agent platform for a team. MOVO provides the product and infrastructure layer around DSH so you can move into real use without assembling authentication, knowledge, administration, governance and delivery systems yourself.

- **Stay native to DSH.** Use the official DSH Runtime, Skills, Tools, MCP integrations and sub-agent capabilities instead of adopting a disconnected proprietary runtime.
- **Deploy a complete product.** Start the user workspace, admin console, APIs, document processing, retrieval and infrastructure together with Docker Compose.
- **Keep control of models and data.** Connect your own model providers and keep application data, knowledge and runtime services in your deployment.
- **Serve users as well as developers.** Give employees a usable workspace while administrators manage accounts, models, knowledge, capabilities, quotas and audit records.
- **Grow without rebuilding the foundation.** Begin with the self-hosted Community Edition and retain the same shared source foundation as deployment requirements expand.

If you only need a low-level Agent runtime, DSH may be enough. Choose MOVO when you need to turn that runtime into a deployable, manageable product for real users.

## What MOVO Provides

| Capability | What you can do |
| --- | --- |
| **DSH-native Agent runtime** | Use planning, tool calls, Skills, sub-agents and governed execution through the bundled DSH Runtime Host. |
| **Tri-engine enterprise knowledge** | Combine **RAG**, **LLM Wiki** and **Knowledge Graph** with web search and multi-round research, retaining citations and supporting evidence. |
| **Document & multimodal intelligence** | Parse PDF, DOCX, XLSX, PPTX, CSV and Markdown files, including images, charts and other visual content. |
| **Content & file generation** | Create reports, articles, editable PPTX decks, spreadsheets, PDFs and Markdown deliverables. |
| **Skills, Tools & MCP** | Reuse workflows and connect HTTP or MCP services to enterprise business systems. |
| **Automation & governance** | Schedule tasks, require approval for sensitive tool actions, trace executions and retain generated artifacts. |
| **Enterprise administration** | Manage organizations, users, roles, models, knowledge, Skills, Tools, audit records and runtime health. |

Typical use cases include enterprise knowledge Q&A, policy and project-material retrieval, multi-source research, competitive analysis, report and presentation generation, spreadsheet processing, translation, template filling and controlled system integration.

## Community Edition

A tenant created by the self-hosted setup flow is marked as `community`:

- No member-count limit;
- Billing and commercial plan enforcement are disabled;
- Self-managed model connections are enabled;
- Data and runtime services remain in your own deployment.

The repository includes the Web user workspace, administration console, desktop application (`apps/desktop-electron/`), conversation and Agent APIs, DSH Runtime Host, document parser and retrieval services, and Docker deployment configuration.

### Browser Agent and Code Agent

The self-hosted Web workspace supports chat, research, knowledge, files and content generation. To use **Browser Agent** or **Code Agent**, install [MOVO Desktop](https://www.himovo.com/en/download.html) (or build it from [`apps/desktop-electron`](apps/desktop-electron)) and connect it to your self-hosted MOVO service.

MOVO Desktop provides the local browser session, code workspace, project terminal and Git integration required by these capabilities. Its source code is included in this repository under [`apps/desktop-electron`](apps/desktop-electron) under the same [MOVO Community License](LICENSE); it is not built or installed by server Docker commands, and can be built locally following [`apps/desktop-electron/BUILDING.md`](apps/desktop-electron/BUILDING.md).

| Capability | Self-hosted Web | MOVO Desktop |
| --- | :---: | :---: |
| Chat, research and enterprise knowledge | ✓ | ✓ |
| Document understanding and content generation | ✓ | ✓ |
| Browser Agent | — | ✓ |
| Code Agent, local projects, terminal and Git | — | ✓ |
| Requires a self-hosted MOVO service | ✓ | ✓, connects to that service |
| Source included in this repository | ✓ | ✓ (`apps/desktop-electron`) |

## Architecture

```mermaid
flowchart LR
    U[User workspace] --> G[Gateway]
    A[Admin console] --> G
    G --> C[Chat API]
    G --> M[Admin API]
    C --> D[DSH Runtime Host]
    C --> P[Document services]
    M --> P
    C --> S[(MongoDB / Redis / Weaviate)]
    M --> S
    P --> S
```

The default Docker Compose deployment starts 12 services: the gateway, two Web applications, three application APIs, the DSH Runtime Host, a document worker, MongoDB, Redis, Weaviate and a one-time secret bootstrap service.

## Deployment and Operations

### Requirements and Platform Notes

- Git
- Docker Desktop, or Docker Engine with Docker Compose v2 or newer (`docker compose` or standalone `docker-compose`)
- At least 8 GB of available memory
- At least 20 GB of available disk space for images and application data
- Network access to the selected image registries during the initial image pull (GHCR/Docker Hub by default, or ACR with `--mirror cn`)
- Credentials for at least one compatible model API to complete setup

<details>
<summary><strong>Platform details (Linux / macOS / Windows WSL 2 / Docker Compose / Offline)</strong></summary>

The quick-start command above works on Linux and macOS. The launcher pulls the selected MOVO and infrastructure images sequentially and keeps retrying network failures until the pull succeeds or the user presses `Ctrl+C`. The first startup downloads several container images and can take some time. Normal users do **not** need to build the images locally.

On Windows, use Docker Desktop with WSL 2 and Ubuntu. Check that Ubuntu exists with `wsl -l -v`, then enter it explicitly with `wsl -d Ubuntu`; do not run MOVO from a prompt beginning with `docker-desktop:`. See the [online setup steps](https://www.himovo.com/en/guide/getting-started.html#windows-enter-ubuntu-not-docker-desktop).

You can also start the default GHCR/Docker Hub images directly with `docker compose up -d`, including from Windows PowerShell or Command Prompt. Neither command requires an `.env` file, but native Compose pulls in parallel and does not provide the launcher's continuous retry loop or readiness wait. For the China mirror, use the `./movo --mirror cn up` launcher command. To build and start local images from source instead, use `./movo up --build`.

For offline or LAN-only installs, see [restricted-network deployment and setup troubleshooting](deploy/RESTRICTED_NETWORKS.md).

</details>

Open `http://localhost:3000/admin/setup` to complete the setup wizard: create your organization and initial accounts, connect a default chat model, and optionally configure embedding, reranking, vision, image generation and Web search providers. Provider credentials are encrypted before storage.

After setup:

| Entry | Default URL | Purpose |
| --- | --- | --- |
| User workspace | `http://localhost:3000/` | Conversations, research, knowledge, files and content generation |
| Admin console | `http://localhost:3000/admin/` | Users, models, knowledge, Skills, Tools and governance |
| Setup wizard | `http://localhost:3000/admin/setup` | First-run initialization only |

### Common Operations

```bash
./movo status
./movo logs chat-api
./movo restart
./movo update
./movo fix       # Only for sequence conflicts reported during upgrade; pauses chat
./movo backup /path/on/a/large-disk/movo-backup
./movo down       # Stop containers and preserve data
./movo down -v    # Permanently delete MOVO data after confirmation
```

For production, pin a release tag instead of using `latest`, and back up data before upgrades. See the [online deployment guide](https://www.himovo.com/en/guide/getting-started.html) for setup details.

<details>
<summary><strong>Configuration (<code>.env</code>) &amp; Build from Source</strong></summary>

### Configuration

The default local deployment does not require an `.env` file. To change the public port, canonical URL, image version or volume prefix:

```bash
cp .env.example .env
```

```env
MOVO_PORT=3000
MOVO_PLUGIN_UI_PORT=3100
MOVO_VOLUME_PREFIX=movo
MOVO_IMAGE_PREFIX=ghcr.io/himovo/movo
MOVO_VERSION=vX.Y.Z
PUBLIC_BASE_URL=https://movo.example.com
```

Keep `MOVO_VOLUME_PREFIX` stable after first startup. DNS, TLS certificates and the external reverse proxy remain the deployment operator's responsibility. Set a distinct `MOVO_PLUGIN_UI_PORT` for each deployment on the same host. For HTTPS, configure `MOVO_PLUGIN_UI_PUBLIC_ORIGIN` to a separate HTTPS origin routed to the plugin UI gateway port.

### Build from Source

Building locally is intended for contributors and developers. Build and start the source tree with:

```bash
./movo up --build
```

To build the images without starting the services:

```bash
./movo build
```

Source builds download Playwright, LibreOffice, Docling and model assets, so they need substantially more time and disk space than the prebuilt-image path.

</details>

## Repository Layout

| Path | Component |
| --- | --- |
| `apps/user-web/` | Vue 3 user workspace |
| `apps/admin-web/` | Vue 3 setup and administration console |
| `apps/desktop-electron/` | Electron desktop client for Browser Agent and Code Agent |
| `services/chat-api/` | FastAPI conversation, task, Agent, Skill and DSH gateway |
| `services/chat-api/dsh/runtime-host/` | Node.js DSH Runtime Host |
| `services/admin-api/` | FastAPI organization, user, model and platform management API |
| `services/document-parser/` | Document parsing, preview, retrieval API and worker |
| `deploy/` | Bootstrap and gateway configuration |

## Contributing and Support

Issues and feature requests are welcome. Clear use cases and reproducible feedback may be implemented quickly when they benefit the wider community. A recent example is the ability to install external Skills directly from ZIP packages.

- [GitHub Discussions](https://github.com/himovo/movo/discussions) for questions, ideas and deployment experience
- [GitHub Issues](https://github.com/himovo/movo/issues) for reproducible bugs
- [Contribution guide](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Community support policy](SUPPORT.md)
- Security, commercial licensing and support: `support@himovo.com`

Before submitting a change, run the relevant checks described in [CONTRIBUTING.md](CONTRIBUTING.md). At minimum, the repository hygiene check is:

```bash
python3 scripts/check_open_source_hygiene.py
```

## License

MOVO is source-available under the [MOVO Community License, Version 1.0](LICENSE), based on Apache License 2.0 with additional conditions. Without written authorization, the license does not permit operating a hosted multi-tenant SaaS or commercial managed hosting service, removing or modifying the MOVO logo, copyright notices, or the MOVO name and brand identity in the frontends, desktop application, or Agents, or selling MOVO or a derivative as an OEM, white-label, or rebranded enterprise Agent platform whose primary product is MOVO itself.

These additional restrictions mean that the MOVO Community License is not the unmodified Apache License 2.0 and should not be represented as an OSI-approved open-source license. For commercial licensing, multi-tenant SaaS authorization, OEM or white-label distribution, or alternative branding rights, contact `support@himovo.com`.

## Optional Desktop Application

Desktop source lives in [`apps/desktop-electron`](apps/desktop-electron). It is not built or installed by server Docker or deployment commands. To develop or package it, enter that directory and follow its build guide. Users supply their own signing, notarization, and distribution configuration; MOVO supplies no official identity or credentials for user builds. MOVO logos, copyright notices, and the MOVO name in Agents remain protected by the repository license, including desktop packages.
