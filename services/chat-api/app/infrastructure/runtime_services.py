"""Process-wide infrastructure used by both the DSH gateway and HTTP APIs."""

from app.core.config import get_settings
from app.governance.action_receipt_store import ActionReceiptStore
from app.infrastructure.observability.kpi_store import RuntimeKPIStore
from app.token_usage import TokenUsageDispatcher


action_receipt_store = ActionReceiptStore()
runtime_kpi_store = RuntimeKPIStore()
token_usage_dispatcher = TokenUsageDispatcher(
    queue_size=int(get_settings().TOKEN_USAGE_QUEUE_SIZE or 512)
)
