from __future__ import annotations

import sys
from http.cookies import SimpleCookie
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1]))

import main
from fastapi.testclient import TestClient


client = TestClient(main.app)


def _auth_headers() -> dict[str, str]:
    return {
        "User-Agent": "Mozilla/5.0",
        "Accept-Language": "en-US,en;q=0.9,es;q=0.8",
    }


def test_create_user_success() -> None:
    response = client.post(
        "/create_user",
        json={
            "name": "Alice",
            "email": "alice@example.com",
            "age": 30,
            "is_subscribed": True,
        },
    )
    assert response.status_code == 200
    assert response.json()["email"] == "alice@example.com"


def test_create_user_invalid_age() -> None:
    response = client.post(
        "/create_user",
        json={
            "name": "Alice",
            "email": "alice@example.com",
            "age": -1,
        },
    )
    assert response.status_code == 422


def test_get_product_and_search() -> None:
    product_response = client.get("/product/123")
    assert product_response.status_code == 200
    assert product_response.json()["name"] == "Smartphone"

    search_response = client.get(
        "/products/search",
        params={"keyword": "phone", "category": "Electronics", "limit": 5},
    )
    assert search_response.status_code == 200
    found_names = [item["name"] for item in search_response.json()]
    assert "Smartphone" in found_names
    assert "Iphone" in found_names


def test_cookie_auth_and_expiration(monkeypatch) -> None:
    main.ACTIVE_USERS.clear()
    local_client = TestClient(main.app)
    base_ts = 1_700_000_000
    monkeypatch.setattr(main.time, "time", lambda: base_ts)

    login_response = local_client.post(
        "/login",
        json={"username": "user123", "password": "password123"},
    )
    assert login_response.status_code == 200
    session_token = login_response.cookies.get(main.SESSION_COOKIE_NAME)
    assert session_token

    monkeypatch.setattr(main.time, "time", lambda: base_ts + 120)
    local_client.cookies.set(
        main.SESSION_COOKIE_NAME,
        session_token,
        domain="testserver.local",
        path="/",
    )
    no_refresh = local_client.get("/profile")
    assert no_refresh.status_code == 200
    assert "set-cookie" not in no_refresh.headers

    monkeypatch.setattr(main.time, "time", lambda: base_ts + 181)
    local_client.cookies.set(
        main.SESSION_COOKIE_NAME,
        session_token,
        domain="testserver.local",
        path="/",
    )
    refresh = local_client.get("/profile")
    assert refresh.status_code == 200
    assert "set-cookie" in refresh.headers
    parsed_cookie = SimpleCookie()
    parsed_cookie.load(refresh.headers["set-cookie"])
    session_token = parsed_cookie[main.SESSION_COOKIE_NAME].value

    monkeypatch.setattr(main.time, "time", lambda: base_ts + 481)
    local_client.cookies.set(
        main.SESSION_COOKIE_NAME,
        session_token,
        domain="testserver.local",
        path="/",
    )
    at_five_minutes = local_client.get("/profile")
    assert at_five_minutes.status_code == 200
    assert "set-cookie" not in at_five_minutes.headers

    monkeypatch.setattr(main.time, "time", lambda: base_ts + 600)
    local_client.cookies.set(
        main.SESSION_COOKIE_NAME,
        session_token,
        domain="testserver.local",
        path="/",
    )
    expired = local_client.get("/profile")
    assert expired.status_code == 401
    assert expired.json() == {"message": "Session expired"}


def test_headers_and_info() -> None:
    headers_response = client.get("/headers", headers=_auth_headers())
    assert headers_response.status_code == 200
    assert headers_response.json()["Accept-Language"] == "en-US,en;q=0.9,es;q=0.8"

    info_response = client.get("/info", headers=_auth_headers())
    assert info_response.status_code == 200
    assert "X-Server-Time" in info_response.headers
