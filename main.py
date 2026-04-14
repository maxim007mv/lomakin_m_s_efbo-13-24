import os
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import JSONResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials, OAuth2PasswordBearer
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from auth import (
    create_access_token,
    decode_access_token,
    hash_password,
    secure_compare,
    verify_basic_credentials,
    verify_password,
)
from database import (
    create_todo,
    create_user,
    delete_todo,
    get_todo_by_id,
    get_user_by_username,
    init_db,
    list_todos,
    update_todo,
)
from models import Message, Todo, TodoCreate, TodoUpdate, Token, User

load_dotenv()

MODE = os.getenv("MODE", "DEV").upper()
if MODE not in {"DEV", "PROD"}:
    MODE = "DEV"

DOCS_USER = os.getenv("DOCS_USER", "docs")
DOCS_PASSWORD = os.getenv("DOCS_PASSWORD", "docs_password")

BASIC_AUTH_USER = os.getenv("BASIC_AUTH_USER", "basic_user")
BASIC_AUTH_PASSWORD = os.getenv("BASIC_AUTH_PASSWORD", "basic_password")

JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "change_this_secret")
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
JWT_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", "30"))

STORE_PLAIN_PASSWORDS = os.getenv("STORE_PLAIN_PASSWORDS", "false").lower() == "true"


def parse_csv_to_set(value: str) -> set[str]:
    return {item.strip() for item in value.split(",") if item.strip()}


ADMIN_USERS = parse_csv_to_set(os.getenv("ADMIN_USERS", "admin"))
GUEST_USERS = parse_csv_to_set(os.getenv("GUEST_USERS", "guest"))

app = FastAPI(
    title="FastAPI KR3",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

limiter = Limiter(key_func=get_remote_address)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

basic_security = HTTPBasic()
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/login")


@app.on_event("startup")
def startup_event() -> None:
    init_db()


def get_role_for_user(username: str) -> str:
    if username in ADMIN_USERS:
        return "admin"
    if username in GUEST_USERS:
        return "guest"
    return "user"


def verify_user_credentials(username: str, password: str) -> bool:
    db_user = get_user_by_username(username)
    if db_user is None:
        return False

    if not secure_compare(username, db_user["username"]):
        return False

    stored_password = db_user["password"]
    if stored_password.startswith("$2"):
        return verify_password(password, stored_password)

    return secure_compare(password, stored_password)


def get_current_user(token: str = Depends(oauth2_scheme)) -> dict[str, Any]:
    payload = decode_access_token(token, JWT_SECRET_KEY, JWT_ALGORITHM)
    username = payload.get("sub")

    if not isinstance(username, str):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token payload",
            headers={"WWW-Authenticate": "Bearer"},
        )

    db_user = get_user_by_username(username)
    if db_user is None or not secure_compare(username, db_user["username"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found",
            headers={"WWW-Authenticate": "Bearer"},
        )

    role = payload.get("role")
    if not isinstance(role, str):
        role = get_role_for_user(username)

    return {"username": username, "role": role}


@app.get("/", response_model=Message)
def root() -> Message:
    return Message(message=f"Service is running in {MODE} mode")


@app.post("/register", response_model=Message)
@limiter.limit("1/minute")
def register_user(request: Request, user: User) -> Message:
    if STORE_PLAIN_PASSWORDS:
        password_to_store = user.password
    else:
        password_to_store = hash_password(user.password)

    created = create_user(user.username, password_to_store)
    if not created:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Username already exists")

    storage_mode = "plain" if STORE_PLAIN_PASSWORDS else "hashed"
    return Message(message=f"User registered successfully ({storage_mode} password storage)")


@app.post("/login", response_model=Token)
@limiter.limit("5/minute")
def login_for_token(request: Request, user: User) -> Token:
    if not verify_user_credentials(user.username, user.password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    role = get_role_for_user(user.username)
    token = create_access_token(
        data={"sub": user.username, "role": role},
        secret_key=JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM,
        expires_minutes=JWT_EXPIRE_MINUTES,
    )
    return Token(access_token=token)


@app.get("/login", response_model=Message)
@limiter.limit("5/minute")
def basic_login(request: Request, credentials: HTTPBasicCredentials = Depends(basic_security)) -> Message:
    verify_basic_credentials(credentials, BASIC_AUTH_USER, BASIC_AUTH_PASSWORD)
    return Message(message="You got my secret, welcome")


@app.post("/todos", response_model=Todo, status_code=status.HTTP_201_CREATED)
def create_todo_endpoint(todo: TodoCreate) -> Todo:
    created = create_todo(todo.title, todo.description, todo.completed)
    return Todo(**created)


@app.get("/todos", response_model=list[Todo])
def get_todos() -> list[Todo]:
    return [Todo(**todo) for todo in list_todos()]


@app.get("/todos/{todo_id}", response_model=Todo)
def get_todo(todo_id: int) -> Todo:
    todo = get_todo_by_id(todo_id)
    if todo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Todo not found")
    return Todo(**todo)


@app.put("/todos/{todo_id}", response_model=Todo)
@app.post("/todos/{todo_id}", response_model=Todo)
def update_todo_endpoint(todo_id: int, todo: TodoUpdate) -> Todo:
    updated = update_todo(todo_id, todo.title, todo.description, todo.completed)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Todo not found")
    return Todo(**updated)


@app.delete("/todos/{todo_id}", response_model=Message)
def delete_todo_endpoint(todo_id: int) -> Message:
    deleted = delete_todo(todo_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Todo not found")
    return Message(message="Todo deleted")


@app.get("/protected_resource", response_model=Message)
def protected_resource(current_user: dict[str, Any] = Depends(get_current_user)) -> Message:
    if current_user["role"] not in {"admin", "user"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied for this role")

    return Message(
        message=(
            "Access granted for "
            f"{current_user['username']} with role {current_user['role']}"
        )
    )


if MODE == "DEV":

    @app.get("/docs", include_in_schema=False)
    def custom_docs(credentials: HTTPBasicCredentials = Depends(basic_security)):
        verify_basic_credentials(credentials, DOCS_USER, DOCS_PASSWORD)
        return get_swagger_ui_html(openapi_url="/openapi.json", title="Protected Docs")


    @app.get("/openapi.json", include_in_schema=False)
    def custom_openapi(credentials: HTTPBasicCredentials = Depends(basic_security)):
        verify_basic_credentials(credentials, DOCS_USER, DOCS_PASSWORD)
        return JSONResponse(app.openapi())


@app.get("/redoc", include_in_schema=False)
def redoc_disabled() -> None:
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")
