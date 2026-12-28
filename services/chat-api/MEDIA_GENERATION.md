# Media generation in MOVO Community

Update admin-api, admin-web, chat-api and user-web together. The two APIs need the same MongoDB database and model secret, as in the community Compose stack. Each chat-api process starts two background workers. No separate queue service or commercial entitlement is required.

## Configure a video model

1. In Models, add a model or a group member, select Video generation and enter the provider's model ID, base URL and key. Keep credentials in the key field. Extra parameters are ordinary model settings visible to administrators.
2. Select the protocol. Leave optional dimensions and duration blank for provider defaults. Set a default duration when the provider may pick a longer duration than desired. Enable first-frame input only for compatible APIs.
3. Save, then run a test. This submits a real request and can incur provider fees. Grant Video generation to applicable position roles. Existing explicitly restricted roles do not gain this capability automatically.
4. Request a video in chat or open **+ → Generate video**. The direct form accepts a single JPEG, PNG or WebP frame up to 8 MiB. The model used for ordinary conversation remains unchanged. The video panel lists the latest 100 tasks for the signed-in user across conversations, including tasks launched before starting a conversation.

### Protocols

- **DashScope** uses the workspace base URL and appends `/api/v1/services/aigc/video-generation/video-synthesis` and `/api/v1/tasks/{task_id}`. It expects asynchronous task responses and MP4 output. For example, use the model ID and workspace endpoint in the [HappyWan guide](https://help.aliyun.com/zh/model-studio/happywan-guide). A basic test can use 720P, 16:9 and 5 seconds.
- **OpenAI Videos compatible** uses a base including the API version, multipart POST to `/videos`, GET by ID and GET of `/videos/{id}/content`. Set a size and duration supported by that deployment.
- **Custom** uses Bearer authorization, relative endpoints, a JSON POST and optional polling via GET. Set the paths to the prompt, first frame, task ID, status, duration and result URL using dot-separated keys and numeric array indexes. For example, `result.files.0.url` reads the first file. A direct URL without a task ID or status is treated as synchronous success. Extra JSON supplies fixed parameters. This adapter does not evaluate arbitrary code or support proprietary signing protocols.

The server must be able to reach the configured endpoint and result storage. Off-origin video downloads require a public HTTPS address. Result downloads do not follow redirects. Files must be MP4 and at most 512 MiB. Browser playback also depends on codec support. No transcoding is performed.

## Editing a generated video

In the model settings, enable only the source video operations supported by the endpoint. Existing configurations default to preview only. A user must have both video generation and model access. The preview lists eligible models and prefers the original model. Each submission creates a separate billable task linked to its parent in the same conversation. The source is resolved by task ID, tenant and owner. The browser never supplies a storage path or provider link.

- DashScope maps edit, reference and extend to the corresponding reference task type. Editing preserves the source aspect ratio and requests automatic duration. A one-way extension can return just the new footage.
- Custom JSON accepts dot-separated field paths for the source video URL and operation. Values are `edit`, `reference` or `extend`. The OpenAI generation adapter does not assume support for source videos.
- Use signed storage URLs accessible from the provider. For local storage, configure a reachable file base URL, or explicitly enable [DashScope temporary uploads](https://help.aliyun.com/zh/model-studio/get-temporary-file-url) for development. This sends the video to external storage on submission. Use approved storage for production and restricted networks.
- The chat and My videos cards open the same viewer. Closing the viewer does not cancel a submitted job. Completed versions remain separate, and Previous version reopens the parent.

## Saving and recovery

The downloader pins a public address for cross-origin results, including HTTP CONNECT tunnels. TLS still verifies the original hostname. Redirects and mixed public/private DNS answers are rejected. Use the configured certificate trust store for corporate proxies.

A generated result enters `saving`. If the initial transfer and five retries fail, the task becomes `save_failed`. Use **Retry save** from the video card or the active admin test. Recovery queries the original provider task with GET and does not submit another generation or add a usage record. For synchronous results without a provider task ID, the original link is eligible for retry for up to 24 hours from task creation. Provider retention and link expiration may limit recovery sooner. The worker removes expired fallback links during periodic cleanup.

Check `video_job_failed` for task ID, stage, error category and retry status. Do not share signed links or API keys.

## Operations and estimates

- Only queued jobs can be cancelled. If submission is interrupted after dispatch, check the provider console before resubmitting. MOVO avoids replaying an uncertain submission. A timeout does not cancel a remote job.
- Keep model connections active and unchanged until in-flight jobs finish. Workers claim jobs atomically. A stopped worker's job becomes eligible for recovery after its five-minute lease. Generate a new task only when an additional billable result is intended.
- The image and video usage table in Platform Operations Analytics follows the selected period and includes model tests. Configure image and video rates separately. A matching resolution tier overrides the default rate. Missing rates or required usage yield an unpriced call. For per-request pricing, enter the request rate as the output rate.
- Generation expenses use the recorded provider result, including results whose subsequent transfer fails. Price edits do not revalue recorded media. Currency totals remain separate. No balances are debited. Use the provider invoice for reconciliation.
- The default model connection follows the existing non-chat priority order. A configured external provider receives the prompt and any supplied frame. Apply local data handling policies before enabling external services.
