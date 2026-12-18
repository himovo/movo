from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, Protocol
from pydantic import BaseModel, Field

ConnectorCapability = Literal["sso", "directory", "bot"]
ConnectorCategory = Literal["collaboration", "iam", "custom"]
ConnectorFieldType = Literal["text", "secret", "url", "select", "number", "boolean"]
MergeMatchKey = Literal["employee_no", "mobile", "email", "login_name"]


@dataclass(frozen=True)
class ConnectorFieldOption:
    value: str
    label_key: str


@dataclass(frozen=True)
class ConnectorFieldSchema:
    key: str
    field_type: ConnectorFieldType
    label_key: str
    required: bool = False
    default: Any = ""
    placeholder_key: str = ""
    help_key: str = ""
    options: tuple[ConnectorFieldOption, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "fieldType": self.field_type,
            "labelKey": self.label_key,
            "required": self.required,
            "default": self.default,
            "placeholderKey": self.placeholder_key,
            "helpKey": self.help_key,
            "options": [{"value": opt.value, "labelKey": opt.label_key} for opt in self.options],
        }


@dataclass(frozen=True)
class ConnectorDefinition:
    provider: str
    category: ConnectorCategory
    title_key: str
    description_key: str
    icon: str
    capabilities: tuple[ConnectorCapability, ...]
    fields: tuple[ConnectorFieldSchema, ...]
    supports_multi_instance: bool = True

    def secret_keys(self) -> set[str]:
        return {item.key for item in self.fields if item.field_type == "secret"}

    def public_keys(self) -> set[str]:
        return {item.key for item in self.fields if item.field_type != "secret"}

    def required_keys(self) -> set[str]:
        return {item.key for item in self.fields if item.required}

    def defaults(self) -> dict[str, Any]:
        return {item.key: item.default for item in self.fields if item.field_type != "secret"}

    def to_dict(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "category": self.category,
            "titleKey": self.title_key,
            "descriptionKey": self.description_key,
            "icon": self.icon,
            "capabilities": list(self.capabilities),
            "fields": [item.to_dict() for item in self.fields],
            "supportsMultiInstance": self.supports_multi_instance,
        }


@dataclass(frozen=True)
class ExternalDepartmentRecord:
    external_id: str
    name: str
    parent_external_id: str = ""
    leader_external_user_ids: tuple[str, ...] = ()
    order: int = 0
    active: bool = True


@dataclass(frozen=True)
class ExternalUserRecord:
    provider_user_id: str
    name: str
    external_user_id: str = ""
    open_id: str = ""
    union_id: str = ""
    employee_no: str = ""
    mobile: str = ""
    email: str = ""
    avatar: str = ""
    department_external_ids: tuple[str, ...] = ()
    primary_department_external_id: str = ""
    leader_of_department_external_ids: tuple[str, ...] = ()
    active: bool = True


@dataclass(frozen=True)
class DirectorySnapshot:
    departments: list[ExternalDepartmentRecord] = field(default_factory=list)
    users: list[ExternalUserRecord] = field(default_factory=list)
    full_scope: bool = True
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ConnectionTestResult:
    ok: bool
    summary_code: str
    details: dict[str, Any] = field(default_factory=dict)


class ConnectorProviderAdapter(Protocol):
    definition: ConnectorDefinition

    async def test_connection(self, config: dict[str, Any], secrets: dict[str, str]) -> ConnectionTestResult: ...

    async def fetch_directory(
        self,
        config: dict[str, Any],
        secrets: dict[str, str],
        directory_settings: dict[str, Any],
    ) -> DirectorySnapshot: ...


class SsoSettingsPayload(BaseModel):
    enabled: bool = True
    workbenchAutoLogin: bool = True
    showOnLoginPage: bool = True
    autoProvision: bool = True
    syncProfileOnLogin: bool = True
    defaultDepartmentId: str = ""
    defaultRoleIds: list[str] = Field(default_factory=list)
    primaryRoleId: str = ""


class DirectorySettingsPayload(BaseModel):
    enabled: bool = False
    rootExternalDeptId: str = "0"
    syncIntervalMinutes: int = Field(default=0, ge=0, le=1440)
    deactivateMissingUsers: bool = True
    syncDepartmentLeaders: bool = True
    defaultRoleIds: list[str] = Field(default_factory=list)
    primaryRoleId: str = ""


class BotSettingsPayload(BaseModel):
    enabled: bool = False
    transportMode: Literal["websocket", "webhook"] = "websocket"
    streamingCard: bool = True
    openInMovoButton: bool = True
    groupReplyMode: Literal["mention_only", "all"] = "mention_only"
    groupSessionScope: Literal["thread", "chat", "per_message"] = "thread"
    knowledgeQaEnabled: bool = False


class ConnectorUpsertPayload(BaseModel):
    provider: str = Field(min_length=2, max_length=32, pattern=r"^[a-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=80)
    enabled: bool = True
    config: dict[str, Any] = Field(default_factory=dict)
    secrets: dict[str, str] = Field(default_factory=dict)
    sso: SsoSettingsPayload = Field(default_factory=SsoSettingsPayload)
    directory: DirectorySettingsPayload = Field(default_factory=DirectorySettingsPayload)
    bot: BotSettingsPayload = Field(default_factory=BotSettingsPayload)


class ConnectorTestPayload(BaseModel):
    provider: str = Field(default="", max_length=32)
    config: dict[str, Any] = Field(default_factory=dict)
    secrets: dict[str, str] = Field(default_factory=dict)


class IdentityPolicyPayload(BaseModel):
    mergeMatchOrder: list[MergeMatchKey] = Field(
        default_factory=lambda: ["employee_no", "mobile", "email"]
    )
    autoLinkOnMatch: bool = True
    allowPasswordLogin: bool = True
    autoRedirectSso: bool = False
    defaultSsoConnectorId: str = ""
    portalBaseUrl: str = Field(default="", max_length=256)
