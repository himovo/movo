"""Transient configuration lookup failures must not become capability changes."""


class ProfileDependencyUnavailable(TimeoutError):
    def __init__(self, dependency: str) -> None:
        self.dependency = dependency
        super().__init__(f"Runtime configuration lookup temporarily unavailable ({dependency}); retry later")
