from __future__ import annotations

from pydantic import BaseModel, EmailStr, Field


class UserCreate(BaseModel):
    name: str = Field(..., min_length=1)
    email: EmailStr
    age: int | None = Field(default=None, gt=0)
    is_subscribed: bool | None = None


class Product(BaseModel):
    product_id: int
    name: str
    category: str
    price: float


class LoginPayload(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)


class CommonHeaders(BaseModel):
    user_agent: str = Field(..., min_length=1)
    accept_language: str = Field(..., min_length=1)
