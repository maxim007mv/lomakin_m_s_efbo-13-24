# Контрольная работа №2 (FastAPI)

Решение заданий `3.1`, `3.2`, `5.1`–`5.5` из материала:
`Контрольная работа №2. Технологии разработки серверных приложений`.

## Структура

- `main.py` — инициализация FastAPI, роуты и бизнес-логика.
- `schemas.py` — Pydantic-модели (`UserCreate`, `Product`, `LoginPayload`, `CommonHeaders`).
- `tests/test_main.py` — автотесты сценариев по заданиям.

## Что реализовано

- `POST /create_user` — создание пользователя с валидацией `UserCreate`.
- `GET /product/{product_id}` — получение товара по id.
- `GET /products/search` — поиск товаров по `keyword`, опционально по `category` и `limit`.
- `POST /login` — логин с JSON/формой и установкой cookie `session_token`.
- `GET /user` и `GET /profile` — защищённые маршруты с проверкой подписанной cookie.
- Логика сессий:
  - истечение через 5 минут неактивности;
  - продление cookie при активности в диапазоне `>=3` и `<5` минут;
  - защита от подделки токена (подпись `itsdangerous`).
- `GET /headers` и `GET /info` через общую модель `CommonHeaders`.
- В `/info` добавлен заголовок ответа `X-Server-Time`.

## Запуск

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload
```

## Быстрые проверки

```bash
# 3.1
curl -X POST http://127.0.0.1:8000/create_user \
  -H "Content-Type: application/json" \
  -d '{"name":"Alice","email":"alice@example.com","age":30,"is_subscribed":true}'

# 3.2
curl "http://127.0.0.1:8000/product/123"
curl "http://127.0.0.1:8000/products/search?keyword=phone&category=Electronics&limit=5"

# 5.1-5.3 (cookie auth)
curl -i -X POST http://127.0.0.1:8000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"user123","password":"password123"}' \
  -c cookies.txt
curl -i http://127.0.0.1:8000/profile -b cookies.txt -c cookies.txt

# 5.4-5.5
curl -i http://127.0.0.1:8000/headers \
  -H "User-Agent: Mozilla/5.0" \
  -H "Accept-Language: en-US,en;q=0.9,es;q=0.8"
curl -i http://127.0.0.1:8000/info \
  -H "User-Agent: Mozilla/5.0" \
  -H "Accept-Language: en-US,en;q=0.9,es;q=0.8"
```

## Тесты

```bash
pytest -q
```
