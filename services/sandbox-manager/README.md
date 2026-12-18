# Sandbox capacity and session continuity

Reading conversation history does not request a runtime or a container. A new turn resolves the current model, tools and skills. A compatible running environment is reused. A profile change creates a successor session from completed native events while retaining the conversation ID. Runtime retirement keeps durable storage.

## Idle policy

The sandbox settings page controls the resident container idle period. The default is 900 seconds. Zero disables both idle and pressure-based retirement of managed runtimes. At capacity, the host can retire a confirmed idle runtime after 60 seconds. Read-only polling and event listeners do not reset the timer. Active turns, jobs, pending questions, approvals and compaction block retirement. A failed probe leaves the runtime in place.

Outside the sandbox manager, local runtime processes use a 15-minute idle period. A supervisor owns the timer for each child. Child processes never independently retire a runtime.

## Skill environments and optional spare containers

Dependency images are keyed by the base image ID and immutable skill bundle digest. The installer and recovery monitor prepare them ahead of execution. A missing image can be rebuilt without restarting the manager. The API waits up to 90 seconds for dependencies before submitting a script for execution. A timeout does not resubmit the script.

Set `MOVO_SANDBOX_CLEAN_SLOTS` in the Compose environment for both chat-api and sandbox-manager to opt in. Start with 1 on a Linux Docker deployment and keep the default 0 when spare capacity is scarce. A value of 0 also disables advance preparation of private task containers. Recreate both services after changing this setting.

- Empty containers share the resident limit and always leave at least one slot for ordinary admission. Queue pressure drains the empty pool.
- A clean lease has a blank work directory. A matching task claims it once, before inputs are written. This requires Linux Docker volume subpaths on a shared filesystem with atomic directory rename. Validate this on the deployment storage driver before enabling.
- Tasks with personal files bypass the empty pool. Their private container can start during input staging after the owner and task are known. Unused reservations expire after 120 seconds.
- Assigned containers are destroyed after task finalization. They never return to the clean pool.

Authenticated `/health` reports resident totals, clean limit, ready slots, hits, misses, maintenance errors and dependency build counts. Counters reset when the manager restarts. Check the settings page and the per-skill build records before retrying a failed build.

## Switching script environments in one turn

Upgrade sandbox-manager before chat-api. The new API requires an authenticated
POST to /v2/script-task-calls with a per-call digest (empty for the base
environment). The legacy v1 route is for older clients only. Do not roll back
the manager while new API workers are serving requests.

Use run_script with environment set to default or skill:<profile name>.
Omission inherits the active Skill. Only authorized profile entries can be
resolved. A task retains one script container at a time. A package change
requires a new read-only Skill mount even when the image is identical.
The task retains its capacity reservation during replacement. A failed start
does not replay code. The next call can recreate the environment.

Keep intermediate files in work_dir or conversation_dir and deliverables in
output_dir. Packaged Skills have a per-task, per-package HOME for temporary
files and local dependencies. These private caches are excluded from audit
archives and removed at task cleanup. The existing personal volume remains
shared within the account. Separate dependency paths do not isolate untrusted
code from personal files. Processes and interpreter state do not migrate.
