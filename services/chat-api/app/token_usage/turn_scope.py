"""Keep usage attribution independent of nested model configuration contexts."""
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Iterator, NamedTuple


class TurnScope(NamedTuple):
    tenant: str
    user: str
    session: str
    message: str


current_turn: ContextVar[TurnScope | None] = ContextVar("usage_turn", default=None)


@contextmanager
def usage_turn(scope: TurnScope) -> Iterator[None]:
    token = current_turn.set(scope if scope.message else None)
    try:
        yield
    finally:
        current_turn.reset(token)
