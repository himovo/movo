"""Directional, evidence-bound semantics for enterprise graph relationships."""

import json


RELATION_GUIDANCE = {
    'IS_A': 'Instance or subtype -> category. Creating or using a thing does not establish classification.',
    'PART_OF': 'Structural component or organizational member -> containing whole or organization. Participation, partnership, investment and customership alone are not membership.',
    'REQUIRES': 'Dependent activity, system or rule -> required resource, prerequisite or action. Retain the requirement conditions.',
    'USES': 'User, activity or system -> explicitly used technology or resource. Do not infer use from a mention.',
    'APPLIES_TO': 'Rule, method or service -> stated scope or subject. Applicability does not establish compliance or successful execution.',
    'PROVIDES': 'Supplier or system -> supplied service or capability. Supplying something does not establish ownership.',
    'MANAGED_BY': 'Managed person, unit or resource -> stated manager. A direct personnel supervisor belongs here; a project-specific technical lead does not imply being that supervisor.',
    'CREATED_BY': 'Work, product or document -> stated author, developer or creator. Preserve credited authorship without inventing ownership.',
    'LOCATED_IN': 'Entity -> stated physical or administrative location. Do not infer location from an organization affiliation.',
    'PRECEDES': 'Earlier step or event -> later step or event. Chronology alone does not establish causation or formal replacement.',
    'CONFLICTS_WITH': 'Explicitly incompatible entities or statements. Preserve the conditions of the conflict; do not infer it from differences alone.',
    'EQUIVALENT_TO': 'Distinct retained nodes explicitly asserted to be equivalent. Alternate names of one referent belong in its aliases, not duplicate nodes.',
    'RESPONSIBLE_FOR': 'Accountable person or team -> project, process, task or system. A named technical lead, delivery lead or process owner establishes scoped responsibility. Preserve the specific role and duties; do not imply ownership, sole accountability or a personnel reporting line.',
    'PARTICIPATES_IN': 'Participant person or organization -> project, activity or event. Participation alone does not establish responsibility, organizational membership or supervision.',
    'EXECUTED_BY': 'Task, procedure or step -> stated performer. Distinguish the person doing work from its accountable owner and approver; preserve planned versus completed execution.',
    'REQUIRES_APPROVAL_BY': 'Application, change or process step -> required approver or approving role. A required approval is not evidence that approval occurred. Preserve amount thresholds, scope and exceptions.',
    'MAINTAINED_BY': 'System, document, asset or knowledge base -> stated maintenance or operations team/person. Maintenance does not imply authorship or ownership.',
    'SUPERSEDES': 'New policy, version or process -> explicitly replaced old policy, version or process. A later date, similar title or version number is insufficient. Preserve effective dates and partial replacements.',
    'OWNED_BY': 'Asset, intellectual property, data or system -> explicitly stated owner. Distinguish legal ownership or explicitly designated business ownership from maintenance, custody and ordinary use.',
    'INTEGRATES_WITH': 'Initiating system -> explicitly integrated counterpart. Sharing a vendor or being listed together is insufficient. Preserve interface scope and stated data-flow direction; do not invent the inverse integration.',
    'PROHIBITS': 'Policy or rule -> expressly forbidden action. Preserve scope, exceptions and conditions. Do not turn a recommendation into a prohibition.',
    'CAUSES': 'Stated cause or event -> stated consequence. Only explicit supported causal statements qualify. Correlation, temporal sequence and a hypothetical risk are not established causation; preserve uncertainty and modality.',
    'MITIGATES': 'Measure or solution -> stated risk or failure it reduces. Mitigation does not imply eliminating the risk or a proven successful outcome.',
    'ADDRESSES': 'Procedure, solution or service -> issue or need it is designed to handle. Intended purpose does not prove that a particular incident was resolved.',
    'COLLABORATES_WITH': 'Explicitly collaborating person, team or organization -> collaborating counterpart. Do not infer partnership from co-occurrence, shared customers or use of a product.',
    'COLLEAGUE_OF': 'Person -> explicitly identified colleague. Same employer or overlapping organization membership alone is insufficient to assert a colleague relationship.',
    'SIMILAR_TO': 'Product, concept or method -> explicitly compared similar counterpart. Preserve the similarity dimension; similarity is not equivalence and cannot be inferred merely from sharing a category.',
}


def build_relation_prompt(base: str, allowed_types) -> str:
    selected = sorted(allowed_types)
    definitions = '\n'.join(f'{label}: {RELATION_GUIDANCE[label]}' for label in selected if label in RELATION_GUIDANCE)
    return (
        base + '\n\nEnabled relationship semantics (source -> target):\n' + definitions
        + '\nCoverage and qualification rules:\n'
          '- Inspect every explicit assignment, participation, execution, approval, maintenance and policy statement, including headings and tables.\n'
          '- If two retained nodes have an explicit statement covered by an enabled type, emit the supported edge as well as any entity attributes. Recording a role only in a description is not sufficient.\n'
          '- Keep role, scope, conditions, effective time and negation in the relationship description and exact supporting quote. Do not invent absent qualifications.\n'
          '- Never assert a positive edge for a negated, denied or merely hypothetical fact. Keep that qualification as attributed evidence when no supported positive relationship applies.\n'
          '- For symmetric collaboration, colleague, similarity, conflict or equivalence statements, emit one edge; traversal may read it from either endpoint. Do not duplicate an inverse.\n'
          '- Example: If Engineer Rae is the technical lead of Project North, emit Engineer Rae RESPONSIBLE_FOR Project North when allowed, with technical lead as the scope. Do not infer that Rae owns the project or supervises all participants.\n'
          '- Custom labels retain their literal meaning. Do not map a statement to a disabled type or weaken it into a generic association.\n'
        + 'Allowed relation types (use these exact strings): ' + json.dumps(selected, ensure_ascii=False)
    )
