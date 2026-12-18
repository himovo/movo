"""Expose only the logical execution environment, never infrastructure identifiers."""


def environment_receipt(completed, digest, requested):
    receipt = getattr(completed, "environment_receipt", None)
    if receipt is None:
        return None  # A pre-upgrade manager cannot attest to a transition.
    if not isinstance(receipt, dict) or receipt.get("digest") != digest:
        raise RuntimeError("Sandbox returned an inconsistent execution environment")
    transition = receipt.get("transition")
    if transition not in ("created", "reused", "switched"):
        raise RuntimeError("Unknown sandbox transition")
    actual = requested if digest else "default"
    if digest and not (requested or "").startswith("skill:"):
        actual = "skill"
    return {"requested": requested or "legacy", "actual": actual, "transition": transition}
