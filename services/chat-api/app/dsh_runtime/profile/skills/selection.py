"""Safe errors for explicit Skill selection. Keep compiler details in server logs."""


class MissingInstructions(ValueError):
    pass


class MissingWorkflowSteps(ValueError):
    pass


class MissingWritingStyle(PermissionError):
    pass


class SelectedSkillError(ValueError):
    def __init__(self, cause: Exception | None = None):
        self.code, message = next(
            ((code, text) for kind, code, text in _REASONS if isinstance(cause, kind)),
            ("skill_unavailable", "The selected Skill is unavailable. Check its status and access."),
        )
        super().__init__(message)

    def detail(self) -> dict[str, str]:
        return {"code": self.code, "message": str(self)}


_REASONS = (
    (MissingInstructions, "skill_no_instructions", "Add instructions to the Skill and publish it again."),
    (MissingWorkflowSteps, "skill_no_steps", "Add executable steps to the workflow and publish it again."),
    (MissingWritingStyle, "skill_no_style", "Check the writing standard linked to this workflow."),
    (PermissionError, "skill_missing_tool", "Check the tools and permissions required by this workflow."),
    ((ValueError, LookupError), "skill_invalid", "Check the Skill configuration and workflow steps."),
)
