# Community workbench statistics

The admin API reads existing MongoDB records. It never rebuilds a collection, creates indexes or writes to the event journal when serving a report.

## Metric definitions

- A window includes its start and excludes its end. The 1, 7 and 30 day periods use equal 24-hour intervals ending at the reported UTC cutoff. Each comparison uses the adjacent window of equal length. A zero baseline has no percentage change.
- The trend uses 24-hour buckets labelled by their UTC end date. The cutoff is shared across the points. A daily average of rates excludes empty buckets. The period rate divides total completions by total completions plus failures.
- Activity counts distinct users and conversations with a run start or finish in the window across server event projections and desktop kernel bindings. This measures recorded activity, including automated runs with a user identity. Department membership reflects the current directory, while additive department volume (sessions, tasks, calls, tokens) uses each user's primary department so totals never double-count multi-department members.
- Client channel distribution groups distinct active conversations across web server bindings, desktop bindings and connector bot conversations. Operating system distribution reads active end-user login sessions and reports explicit OS telemetry coverage over total active login sessions.
- A task is a conversation and message pair. The latest terminal event by stream ordinal determines its outcome. Volume includes cancellations. Success rates exclude cancellations and unfinished tasks. Execution success does not assess output quality.
- Tool calls use completed and failed events grouped by conversation, message and call ID. Duration requires both timestamps. Plugin tools count once under plugins. Installation inventory uses organization-owned plugins. Execution counts include tenant events attributed to a plugin name.
- Skill activity measures selections by scope and source ID. The linked success rate follows the outcome of the selected task when known. Multiple selected skills can share one task outcome.
- Model totals include probes and background workloads. Model categories use configured capabilities where available. Price estimates use the current catalog. Cache hit rate is cached input tokens divided by input tokens with a valid reported cache count. Coverage is that denominator divided by all input tokens.
- Knowledge processing counts document indexing and Wiki or Graph processing states. This is a point-in-time measure. Resource additions count surviving records created within the last seven days.
- Missing historical event records cannot be recovered from token volume or undated audit IDs.

## Operations

Use the existing maintenance command from the admin API directory with the intended deployment configuration during a low-traffic window.

```sh
python -m app.services.analytics_indexes
```

It adds missing tenant and timestamp indexes for token logs, execution projections and knowledge usage. Index creation can consume database capacity. It runs separately from application startup and requests.

The report connection pool is separate from operational requests. A process admits one cold snapshot scan at a time. It reads 30 days for the trend or 60 days for the 30-day comparison. Each aggregation has a 3.5 second database budget and disk spill disabled. An unavailable snapshot returns HTTP 503 with a retry delay. The snapshot cache lasts 60 seconds and the capability response cache lasts 30 seconds. Use the reported cutoff to evaluate freshness.

For high-volume deployments measure cold query latency, MongoDB CPU, memory and operational request latency before rollout. Report workers share database infrastructure with operational traffic. Avoid raising query budgets without checking the index plan.

## Reproducible checks

Use an isolated MongoDB instance for the integration test. It creates and drops a uniquely named test database.

```sh
MOVO_TEST_MONGO_URI=mongodb://127.0.0.1:37941 python -m pytest tests/test_workbench_metrics.py
```
