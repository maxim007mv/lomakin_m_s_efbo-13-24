from __future__ import annotations

import json
import os
import re
import time
import uuid
from datetime import datetime
from typing import Annotated, Any
from urllib.parse import parse_qsl

from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from itsdangerous import BadSignature, Signer
from pydantic import ValidationError

from schemas import CommonHeaders, LoginPayload, Product, UserCreate


app = FastAPI(title="Контрольная работа №2")

SESSION_COOKIE_NAME = "session_token"
SESSION_MAX_AGE_SECONDS = 300
SESSION_REFRESH_THRESHOLD_SECONDS = 180
SESSION_SECRET = os.getenv("SESSION_SECRET", "dev-secret-for-kr2")
SESSION_SIGNER = Signer(SESSION_SECRET)

USERS_DB = {"user123": "password123"}
ACTIVE_USERS: dict[str, str] = {}

ACCEPT_LANGUAGE_PATTERN = re.compile(
    r"^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})?(?:\s*;\s*q=(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?))?"
    r"(?:\s*,\s*[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})?(?:\s*;\s*q=(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?))?)*$"
)


SAMPLE_PRODUCTS: list[Product] = [
    Product(product_id=123, name="Smartphone", category="Electronics", price=599.99),
    Product(product_id=456, name="Phone Case", category="Accessories", price=19.99),
    Product(product_id=789, name="Iphone", category="Electronics", price=1299.99),
    Product(product_id=101, name="Headphones", category="Accessories", price=99.99),
    Product(product_id=202, name="Smartwatch", category="Electronics", price=299.99),
]

PRODUCTS_BY_ID = {product.product_id: product for product in SAMPLE_PRODUCTS}


class SessionAuthError(Exception):
    def __init__(self, message: str) -> None:
        self.message = message
        super().__init__(message)


@app.exception_handler(SessionAuthError)
async def session_auth_error_handler(_: Request, exc: SessionAuthError) -> JSONResponse:
    return JSONResponse(status_code=401, content={"message": exc.message})


def set_session_cookie(response: Response, session_token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_token,
        httponly=True,
        secure=False,
        max_age=SESSION_MAX_AGE_SECONDS,
        samesite="lax",
    )


def create_session_token(user_id: str, last_activity_ts: int) -> str:
    payload = f"{user_id}.{last_activity_ts}"
    signed_value = SESSION_SIGNER.sign(payload.encode("utf-8"))
    return signed_value.decode("utf-8")


def decode_session_token(session_token: str) -> tuple[str, int]:
    try:
        unsigned_value = SESSION_SIGNER.unsign(session_token.encode("utf-8")).decode("utf-8")
    except BadSignature as exc:
        raise SessionAuthError("Invalid session") from exc

    parts = unsigned_value.split(".")
    if len(parts) != 2:
        raise SessionAuthError("Invalid session")

    user_id, ts_string = parts
    try:
        uuid.UUID(user_id)
    except ValueError as exc:
        raise SessionAuthError("Invalid session") from exc

    try:
        last_activity_ts = int(ts_string)
    except ValueError as exc:
        raise SessionAuthError("Invalid session") from exc

    return user_id, last_activity_ts


def validate_and_refresh_session(
    response: Response, session_token: str | None
) -> tuple[str, str]:
    if not session_token:
        raise SessionAuthError("Unauthorized")

    user_id, last_activity_ts = decode_session_token(session_token)
    username = ACTIVE_USERS.get(user_id)
    if not username:
        raise SessionAuthError("Invalid session")

    now_ts = int(time.time())
    elapsed = now_ts - last_activity_ts

    if elapsed < 0:
        raise SessionAuthError("Invalid session")
    if elapsed > SESSION_MAX_AGE_SECONDS:
        raise SessionAuthError("Session expired")

    if SESSION_REFRESH_THRESHOLD_SECONDS <= elapsed < SESSION_MAX_AGE_SECONDS:
        refreshed_session = create_session_token(user_id, now_ts)
        set_session_cookie(response, refreshed_session)

    return user_id, username


async def parse_login_payload(request: Request) -> LoginPayload:
    content_type = request.headers.get("content-type", "").lower()

    if "application/json" in content_type:
        try:
            data = await request.json()
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON payload") from exc
    elif "application/x-www-form-urlencoded" in content_type or "multipart/form-data" in content_type:
        form = await request.form()
        data = dict(form)
    else:
        raw_body = (await request.body()).decode("utf-8").strip()
        if not raw_body:
            raise HTTPException(status_code=400, detail="Request body is empty")
        try:
            data = json.loads(raw_body)
        except json.JSONDecodeError:
            data = dict(parse_qsl(raw_body))

    try:
        return LoginPayload.model_validate(data)
    except ValidationError as exc:
        raise HTTPException(
            status_code=400,
            detail="Both username and password are required",
        ) from exc


def serialize_common_headers(headers: CommonHeaders) -> dict[str, str]:
    if not ACCEPT_LANGUAGE_PATTERN.fullmatch(headers.accept_language.strip()):
        raise HTTPException(status_code=400, detail="Invalid Accept-Language format")

    return {
        "User-Agent": headers.user_agent,
        "Accept-Language": headers.accept_language,
    }


def common_headers_dependency(
    user_agent: Annotated[str | None, Header(alias="User-Agent")] = None,
    accept_language: Annotated[str | None, Header(alias="Accept-Language")] = None,
) -> CommonHeaders:
    if user_agent is None:
        raise HTTPException(status_code=400, detail="Missing required header: User-Agent")
    if accept_language is None:
        raise HTTPException(status_code=400, detail="Missing required header: Accept-Language")

    try:
        return CommonHeaders.model_validate(
            {
                "user_agent": user_agent,
                "accept_language": accept_language,
            }
        )
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail="Invalid header values") from exc


@app.post("/create_user", response_model=UserCreate)
def create_user(user: UserCreate) -> UserCreate:
    return user


@app.get("/products/search", response_model=list[Product])
def search_products(
    keyword: str,
    category: str | None = None,
    limit: int = 10,
) -> list[Product]:
    if not keyword.strip():
        raise HTTPException(status_code=400, detail="Query parameter 'keyword' cannot be empty")
    if limit <= 0:
        raise HTTPException(status_code=400, detail="Query parameter 'limit' must be positive")

    keyword_lower = keyword.lower()
    filtered = [product for product in SAMPLE_PRODUCTS if keyword_lower in product.name.lower()]

    if category:
        category_lower = category.lower()
        filtered = [product for product in filtered if product.category.lower() == category_lower]

    return filtered[:limit]


@app.get("/product/{product_id}", response_model=Product)
def get_product(product_id: int) -> Product:
    product = PRODUCTS_BY_ID.get(product_id)
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    return product


@app.post("/login")
async def login(request: Request, response: Response) -> dict[str, Any]:
    payload = await parse_login_payload(request)
    expected_password = USERS_DB.get(payload.username)
    if expected_password != payload.password:
        raise SessionAuthError("Unauthorized")

    user_id = str(uuid.uuid4())
    ACTIVE_USERS[user_id] = payload.username
    session_token = create_session_token(user_id, int(time.time()))
    set_session_cookie(response, session_token)

    return {
        "message": "Login successful",
        "user_id": user_id,
    }


@app.get("/user")
def user_profile(
    response: Response,
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict[str, str]:
    user_id, username = validate_and_refresh_session(response, session_token)
    return {
        "user_id": user_id,
        "username": username,
    }


@app.get("/profile")
def profile(
    response: Response,
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict[str, Any]:
    user_id, username = validate_and_refresh_session(response, session_token)
    return {
        "profile": {
            "user_id": user_id,
            "username": username,
        }
    }


@app.get("/headers")
def read_headers(
    headers: Annotated[CommonHeaders, Depends(common_headers_dependency)]
) -> dict[str, str]:
    return serialize_common_headers(headers)


@app.get("/info")
def read_info(
    response: Response,
    headers: Annotated[CommonHeaders, Depends(common_headers_dependency)],
) -> dict[str, Any]:
    serialized_headers = serialize_common_headers(headers)
    response.headers["X-Server-Time"] = datetime.now().replace(microsecond=0).isoformat()
    return {
        "message": "Добро пожаловать! Ваши заголовки успешно обработаны.",
        "headers": serialized_headers,
    }


@app.get("/")
def root() -> dict[str, str]:
    return {"message": "FastAPI KR2 is running"}
