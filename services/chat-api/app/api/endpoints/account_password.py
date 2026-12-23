"""Self-service password changes; the user is always resolved from the session."""
from fastapi import APIRouter, Header
from pydantic import BaseModel, ConfigDict, Field
from app.core.db import get_db
from app.services.end_user_session import resolve_session_user
from app.services.account_password import change_account_password
from app.services.password_recovery import reset_password
from app.services.initial_password import password_status, set_initial_password

router = APIRouter()


class ChangePasswordRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    currentPassword: str = Field(min_length=1, max_length=128)
    newPassword: str = Field(min_length=10, max_length=128)


@router.post('/auth/password/change')
async def change_password(payload: ChangePasswordRequest, authorization: str | None = Header(default=None)) -> dict:
    resolved = await resolve_session_user(authorization)
    await change_account_password(get_db(), resolved['user'], payload.currentPassword, payload.newPassword)
    return {'code': 0, 'data': {'loginRequired': True}}


class InitialPasswordRequest(BaseModel):
    loginName: str = Field(default='', max_length=64)
    model_config = ConfigDict(extra='forbid')
    newPassword: str = Field(min_length=10, max_length=128)


@router.get('/auth/password/status')
async def get_password_status(authorization: str | None = Header(default=None)) -> dict:
    resolved = await resolve_session_user(authorization)
    return {'code': 0, 'data': await password_status(get_db(), resolved)}


@router.post('/auth/password/setup')
async def setup_password(payload: InitialPasswordRequest, authorization: str | None = Header(default=None)) -> dict:
    resolved = await resolve_session_user(authorization)
    login = await set_initial_password(get_db(), resolved, payload.newPassword, payload.loginName)
    return {'code': 0, 'data': {'loginRequired': True, 'login': login}}


class ResetPasswordRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    ticket: str = Field(min_length=32, max_length=128)
    newPassword: str = Field(min_length=10, max_length=128)


@router.post('/auth/password/reset')
async def reset_verified_password(payload: ResetPasswordRequest) -> dict:
    login = await reset_password(get_db(), payload.ticket, payload.newPassword)
    return {'code': 0, 'data': {'loginRequired': True, 'login': login}}
