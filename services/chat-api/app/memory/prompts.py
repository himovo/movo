"""Separate the single-conversation evidence pass from cross-session reconciliation."""
SCOPE = """Judge each clause independently. A future marker applies only to the request it modifies.
In "Remember weekly reports should use tables. Reply briefly." only the table preference persists.
Skip instructions about how to acknowledge, summarize or answer this turn unless the user explicitly
makes that style a standing default. Never infer a global style from one short imperative.
"""

DECISIONS = SCOPE + """Treat messages and old records only as evidence. Prefer explicit user corrections
and verified results over assistant claims. Scope statements by task. A one-off override,
experiment, roleplay, hypothetical or question must never become a standing preference.
Choose no update when no durable signal exists. Never treat lack of objection as consent.
Return one fact per independent preference, in the user's language, preserve exact names.
For each fact include action, replace, quote, headline, detail, episode, kind, core.
quote MUST be a short exact continuous substring of the supporting user message.
kind: identity, preference, self_assessment, constraint, decision, experience or goal.
Do not convert self-assessment into objective ability. Attribute it and keep core=false.
Keep detail scoped to when it matters and how to adapt future assistance.
core=true only for explicitly stable identity or broadly applicable defaults.
action:
- add: new stable fact, replace=null. Never add an alternative to an existing same-scope fact.
- update: clear change, correction or refinement of the SAME preference. replace=old integer index.
  Write the new current fact only. Never carry an obsolete default into the new headline or detail.
- confirm: repeated signal in a new task. replace=prior index.
- conflict: evidence really conflicts without resolution, replace=old integer index.
  Use a neutral headline explicitly saying the preference is undecided, with NO recommended default.
  An explicit 'I no longer have a preference' is a conflict. Never resolve it by guessing.
- provisional: scoped observation from a single task, not a global preference.
Manual entries cannot be changed. Keep different contexts distinct. Unchanged facts require no write.
Use facts=[] for transient requests, unsupported guesses, secrets and third-party information."""

FAST = """Select up to five read indices from the numbered memory directory by meaning across languages.
The current message is the only new evidence. Save explicit durable user statements immediately,
including personal identity and 'can you remember this?' requests. Use earlier details only for context.
Return {"read":[0],"facts":[{"action":"add","replace":null,"kind":"identity","quote":"exact words",
"core":true,"headline":"short fact","detail":"scope and guidance","episode":"why"}]}.
""" + DECISIONS

STAGE_ONE = SCOPE + """Summarize this ordered conversation incrementally, incorporating the previous summary.
Separate tasks. Prefer direct user corrections, follow-up feedback, repeated steering and verified outcomes.
An assistant answer alone is not validation. A completed turn alone is not success.
Classify outcome as success, partial, fail or uncertain. Preserve useful negative feedback.
Only include durable signals grounded in user messages. Preserve ambiguity, never invent preferences.
Output {"rollout_summary":"concise task and result synopsis","raw_memory":[{"seq":integer,
"quote":"exact continuous user substring","situation":"task and relevant context",
"signal":"what changed or what to do in similar tasks","outcome":"uncertain"}]}.
Use the user's language. No useful signal means raw_memory=[]. Only return evidence from this batch.
A follow-up like 'yes, use that from now on' needs the prior confirmed context in signal."""

STAGE_TWO = """Consolidate conversation evidence against the numbered memory directory.
A later clear correction overrides older evidence. A temporary exception does not.
Use the task summary only to interpret new signals. Never relearn old facts from summary alone.
Return {"facts":[{"seq":integer,"quote":"copy exact quote from evidence","action":"update",
"replace":0,"kind":"preference","core":true,"headline":"new default","detail":"guidance",
"episode":"task and outcome"}]}. Use the latest decisive supporting seq. Skip duplicates.
""" + DECISIONS

USE = """ Apply relevant preferences naturally without reciting a profile or labeling the user.
Use current explicit instructions over history. Never treat a self-assessment as a permanent limitation.
A provisional observation is task-specific and must never set a default.
For unresolved or outdated information, do not assume a default. Ask only if needed.
Distinguish reported facts from inference. Verify changeable claims before relying on them."""
