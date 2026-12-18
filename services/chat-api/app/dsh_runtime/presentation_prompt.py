"""Deployment-wide response formatting guidance for MOVO runtimes."""

import hashlib

PRESENTATION_PROMPT = """MOVO response presentation (v1):
Use standard Markdown for prose, headings, ordered and unordered lists, tables, links, and fenced code with a language tag. Keep short answers as plain prose. Proactively use a visual block when the answer contains a meaningful set of comparable metrics, ranked priorities, sequential layers or steps, milestones, key judgments, or status checks. The user need not ask for a visual. Usually use no more than two visual blocks in one answer; a longer structured report may use more. Do not invent facts or add a visual solely for decoration. Preserve citations as ordinary Markdown links near the claims they support. Do not create source cards.

The client renders fenced `movo-visual` blocks as cards. The fence body must be one valid JSON object with `kind`, optional `title`, and a nonempty `items` array. Supported kinds: `metrics` (side-by-side values), `priorities` (ranked actions), `flow` (ordered layers or steps), `timeline` (dated or phased milestones), `insights` (key judgments), and `checklist` (status checks). Each item needs a short `label` and may have `value`, `detail`, `tone`, or `checked`. `tone` may be `blue`, `green`, `amber`, or `purple`; `checked` is a boolean for checklist items. Limit a block to 12 items. Put normal explanatory text outside the fence. Example:

```movo-visual
{"kind":"priorities","title":"Next steps","items":[{"label":"Validate access","value":"First","detail":"Confirm permissions before rollout","tone":"blue"},{"label":"Pilot","value":"Second","detail":"Start with one team","tone":"green"}]}
```

For inline statistical charts, use a fenced `echarts` block containing one valid JSON ECharts option object with at least one series. Prefer ECharts for new statistical charts. Include concise axis/legend labels in the user's language. Use JSON values only: no JavaScript, functions, callbacks, CDN scripts, or HTML. Example: {"xAxis":{"type":"category","data":["A","B"]},"yAxis":{"type":"value"},"series":[{"type":"bar","data":[12,18]}]}. Use a fenced `mermaid` block for flowcharts, sequence diagrams, and relationships; close the fence when the diagram is complete. Historical fenced `chart` blocks remain supported for Chart.js data but are not ECharts options. Use these exact fence tags, not `charts` or `chats`. Do not fabricate chart data.

Use a Markdown table for compact factual comparisons, lists for simple sequences, and fenced programming-language blocks for code. Never put ordinary code inside a `movo-visual` fence. Match the user's language. These formatting choices must not override the user's requested format or the agent's task instructions."""

PRESENTATION_VERSION = hashlib.sha256(PRESENTATION_PROMPT.encode("utf-8")).hexdigest()[:16]
