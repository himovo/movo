"""Independent video protocol settings and per-capability media rate cards."""
import json
import re
from typing import Literal
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class Rate(Settings):
    resolution: str = Field(default="", max_length=30, pattern=r"^[a-zA-Z0-9*xX_-]*$")
    input: float = Field(default=0, ge=0, le=1000000)
    output: float = Field(default=0, ge=0, le=1000000)


class Card(Rate):
    unit: Literal["image", "second", "request", "tokens"]
    currency: Literal["CNY", "USD"] = "CNY"
    tiers: list[Rate] = Field(default_factory=list, max_length=32)

    @model_validator(mode="after")
    def unique_rates(self):
        keys = {r.resolution.upper().replace("*", "X") for r in self.tiers}
        if "" in keys or len(keys) != len(self.tiers):
            raise ValueError("invalid tier")
        return self


class Video(Settings):
    protocol: Literal["dashscope", "openai", "custom"]
    resolution: str = Field(default="", max_length=24, pattern=r"^[a-zA-Z0-9*xX_-]*$")
    ratio: str = Field(default="", pattern=r"^(?:[1-9]\d{0,3}:[1-9]\d{0,3}|adaptive)?$")
    duration: int | None = Field(default=None, ge=1, le=3600)
    maxDuration: int = Field(default=45, ge=1, le=3600)
    firstFrame: bool = False
    operations: list[Literal["edit", "reference", "extend"]] = Field(default_factory=list, max_length=3)
    temporaryUpload: bool = False
    videoField: str = "video_url"
    operationField: str = "operation"
    submit: str = "/videos"
    query: str = "/videos/{task_id}"
    taskPath: str = "id"
    statusPath: str = "status"
    urlPath: str = "url"
    secondsPath: str = "duration"
    success: str = "completed,succeeded"
    failure: str = "failed,canceled,cancelled"
    promptField: str = "prompt"
    imageField: str = "image"
    extra: str = Field(default="", max_length=8192)
    interval: int = Field(default=10, ge=3, le=120)
    timeout: int = Field(default=1800, ge=60, le=86400)

    @model_validator(mode="after")
    def validate_protocol(self):
        if self.duration and self.duration > self.maxDuration:
            raise ValueError("duration")
        if not isinstance(json.loads(self.extra or "{}"), dict):
            raise ValueError("extra")
        if self.protocol == "openai" and self.operations:
            raise ValueError("unsupported_operation")
        if len(set(self.operations)) != len(self.operations):
            raise ValueError("duplicate_operation")
        if not self.operations:
            self.temporaryUpload = False
        if self.temporaryUpload and self.protocol != "dashscope":
            raise ValueError("unsupported_upload")
        if self.protocol == "custom" and self.operations:
            paths = [self.videoField, self.operationField, self.promptField, "model", "duration", "resolution", "ratio"]
            for i, path in enumerate(paths):
                if any(path == other or path.startswith(other + ".") or other.startswith(path + ".")
                       for other in paths[:i]):
                    raise ValueError("field_conflict")
        if self.protocol == "custom":
            if self.query.count("{task_id}") != 1:
                raise ValueError("query")
            for path in (self.submit, self.query.replace("{task_id}", "id")):
                if not re.fullmatch(r"/[\w.-]+(?:/[\w.-]+)*", path) or ".." in path:
                    raise ValueError("endpoint")
            for field in (self.taskPath, self.statusPath, self.urlPath, self.secondsPath, self.promptField, self.imageField, self.videoField, self.operationField):
                if not re.fullmatch(r"[\w-]+(?:\.[\w-]+)*", field):
                    raise ValueError("field")
        return self


def media_settings(raw, capabilities):
    result = {}
    try:
        if "video_generation" in capabilities:
            result["video"] = Video.model_validate(raw.get("video") or {}).model_dump()
        for key, kind in (("imageRate", "image"), ("videoRate", "video")):
            if kind + "_generation" in capabilities and raw.get(key):
                card = Card.model_validate(raw[key])
                if card.unit not in ("tokens", "request", "image" if kind == "image" else "second"):
                    raise ValueError("unit")
                result[key] = card.model_dump()
        return result
    except (ValueError, ValidationError):
        raise HTTPException(400, "invalid_media_configuration") from None
