"""Validated employee profile and name-only requests."""

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints


class UserRenamePayload(BaseModel, extra="forbid"):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class UserUpdatePayload(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    mobile: str = Field(min_length=1, max_length=32)
    email: str = Field(min_length=1, max_length=128)
    status: str = Field(default="active", pattern=r"^(active|disabled)$")
    source: str = Field(default="local", pattern=r"^[a-z0-9_-]{2,32}$")
    sourceUserId: str = Field(default="", max_length=128)
    employeeNo: str = Field(default="", max_length=64)
    primaryDepartmentId: str | None = Field(default=None, min_length=1)
    departmentIds: list[str] = Field(default_factory=list)
    loginName: str = Field(default="", max_length=64)
    resetPassword: str = Field(default="", max_length=128)
    primaryRoleId: str | None = Field(default=None, min_length=1)
    roleIds: list[str] | None = Field(default=None, min_length=1)
