"""Domain-neutral graph placement and qualification contract."""

GRANULARITY_RULES = """
Node placement contract (apply before emitting the inventory):
1. Decide whether each fact belongs to an independently referable object, a reusable subject, an operational activity, an object property, or a relationship qualifier. Do not use a noun-phrase list as a node list.
2. Keep identified people, organizations, projects, systems, specific documents/versions, assets and events even after one mention when an explicit business identity or factual relationship establishes them. Frequency, length and a dedicated paragraph are not admission thresholds.
3. Admit an abstract subject when the source defines/distinguishes it, gives substantive rules about it, or treats it as an independently referable object with meaningful business relations. Being a familiar term, appearing in a heading, or being the grammatical object of a verb alone is insufficient.
4. Admit an activity when it is an independently identified process, step or event with participants, inputs/outputs, ordering or operational rules. Retain the complete source-attested action label. Do not connect static field names as if they were activities.
5. Incidental duties, fields, list entries, quantities, statuses and descriptive fragments normally belong in properties or qualifiers. Promote one only when the source provides independent identity or subject/operational evidence, not merely because it could be searched for.
6. Attribute owner matters: permanent object information belongs on the object. A person's role, duties, scope, conditions and effective time for one assignment belong on that assignment relationship, not on the person globally. Do not lose information when omitting a node.
7. Do not discard a valid independent node merely because it has no edge. Do not invent edges to make the picture connected. Distinct scope, versions and referents must remain distinguishable.

Return {"entities": [...], "properties": [...]}.
Each entity additionally requires semanticType (object|concept|activity) and admission:
{basis: identified_object|defined_subject|operational_object, quote: exact source substring, chunkIds: [supplied IDs]}.
Use identified_object for specific business objects; defined_subject for an independently supported abstract topic; operational_object for a process/step/event. Entity kind remains entity or concept for UI compatibility.
admission.quote must substantiate the choice, not only repeat the name. A missing or unsupported admission is rejected.
properties contains {owner: exact retained node name, label, value, quote, chunkIds}. Preserve incidental object properties with their exact evidence. Assignment-specific facts must instead be carried as relation qualifiers in the relationship pass.
Use source-language labels and values, and supplied chunk IDs. Never invent information to fill this schema.

Examples across domains:
- 'Dana leads Project Cedar, handling scheduling and client updates': keep Dana and Project Cedar, not separate scheduling/client-updates nodes without independent evidence. Capture project-scoped role and duties on their responsibility edge.
- 'The access review procedure consists of requesting access, verifying eligibility, and approval; verification consumes the employee record': the procedure and independently described steps can be activities. Do not use an employee-record field as a workflow step.
- 'Policy Delta defines protected records as customer identifiers and restricts their export': the policy and source-defined protected-record category may be nodes; an incidental threshold is a condition, not another node.
- The same phrase can be an incidental property in one source and an independently governed process in another. Decide from evidence, never a word blacklist.
"""

RELATION_QUALIFICATION = """
Relationship qualification contract:
- Source inventory includes semanticType and admission. Use only admitted endpoints; do not reconstruct omitted duty/field nodes from prose.
- Emit qualifiers: [{label, value, quote, chunkIds}] for explicit role, duty, scope, applicability, threshold, effective time and other contextual restrictions. Labels/values use the source language; every quote is verbatim and independently cited.
- Include assertion: established|ongoing|normative|planned|conditional|hypothetical|negated. Never emit positive edges for hypothetical or negated statements. A requirement is normative, not evidence that it happened. A proposed future creation is planned, never established creation. Retain that distinction in the description and qualifiers.
- Never substitute object names for their actions in temporal/process edges. If source-attested action endpoints were not admitted, retain the rule as a property rather than inventing or truncating action names.
- Preserve scope on the relationship: two people can be responsible for one project in different roles. These are distinct assignments, not contradictory facts or global attributes of those people.
- Do not infer person-to-person reporting from project responsibility, completed construction from intent to build, or unconditional requirements from a conditional instruction.
- Carry modality through every derived edge: an activity described only inside a prohibition, requirement or plan is not evidence of an actual execution, use, creation or outcome. Do not add factual execution edges merely to connect its inputs or outputs; retain the normative/planned context if a structural relation is explicitly justified.
- For EACH relation supply stateEvidence: {mode: actual|ongoing|intended|required|conditional, quote: verbatim passage, chunkIds: [source IDs]}. Missing or unsupported state evidence rejects the relation. Do not use a negated, hypothetical or uncertain statement as positive state evidence.
- Classify the EXACT predicate claim, separately from the existence of its endpoints. An existing assignment can be actual while its intended outcome remains planned. A named initiative, an assigned owner, or an explanatory disclaimer does not prove its deliverable has been created, delivered or approved.
- actual requires source support that the predicate already holds or the outcome occurred. ongoing means the predicate is being performed without establishing completion. intended means purpose, proposal, target or future outcome. required means a rule/obligation rather than performance. conditional retains the applicable precondition.
- Produce descriptions consistent with this evidence mode, not a stronger headline softened by a disclaimer. The application derives assertion from mode: actual=established, ongoing=ongoing, intended=planned, required=normative, conditional=conditional. A separate assertion field cannot override the cited mode.
- Examples: a grant naming a laboratory as a future deliverable is intended creation, even if the grant itself exists; an ongoing migration is ongoing, not completed migration; a signed role assignment can be actual responsibility before the assigned work is done; a required inspection is normative, not proof it passed. Apply these distinctions in every domain and language.
"""
