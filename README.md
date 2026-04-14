# FastAPI KR3 (Контрольная работа №3)

Полноценное учебное серверное приложение на FastAPI с:
- регистрацией и логином пользователей;
- Basic Auth и JWT Auth;
- RBAC (roles: `admin`, `user`, `guest`);
- CRUD для Todo;
- SQLite без ORM (чистый SQL);
- ограничением запросов через `slowapi`;
- переключением режимов `DEV` / `PROD` для документации API.

## Структура проекта

- `main.py` — инициализация FastAPI, роуты, режимы `DEV/PROD`, лимиты, RBAC.
- `models.py` — Pydantic-модели (`UserBase`, `User`, `UserInDB`, `Todo`, ...).
- `database.py` — SQLite и SQL-операции (users + todos).
- `auth.py` — bcrypt/PassLib, JWT (PyJWT), проверки через `secrets.compare_digest`.
- `.env.example` — переменные окружения.
- `requirements.txt` — зависимости.

## Требования

- Python 3.10+
- pip

## Быстрый запуск

1. Перейдите в папку проекта:

```bash
cd "/Users/maxim/Desktop/институт/второй курс /гитмадинов/kr3"
```

2. Создайте и активируйте виртуальное окружение:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

3. Установите зависимости:

```bash
pip install -r requirements.txt
```

4. Создайте `.env` на основе шаблона:

```bash
cp .env.example .env
```

5. Запустите приложение:

```bash
uvicorn main:app --reload
```

Приложение будет доступно по адресу:
- `http://127.0.0.1:8000`

## Переменные окружения

Пример уже есть в `.env.example`:

```env
MODE=DEV
DB_PATH=app.db

DOCS_USER=docs
DOCS_PASSWORD=docs_password

BASIC_AUTH_USER=basic_user
BASIC_AUTH_PASSWORD=basic_password

JWT_SECRET_KEY=change_this_secret
JWT_ALGORITHM=HS256
JWT_EXPIRE_MINUTES=30

ADMIN_USERS=admin
GUEST_USERS=guest

STORE_PLAIN_PASSWORDS=false
```

### Важные флаги

- `MODE=DEV`
  - `/docs` и `/openapi.json` доступны только по Basic Auth (`DOCS_USER` / `DOCS_PASSWORD`).
  - `/redoc` скрыт (`404`).
- `MODE=PROD`
  - `/docs`, `/openapi.json`, `/redoc` скрыты (`404`).
- `STORE_PLAIN_PASSWORDS=true`
  - режим задания 8.1: пароль сохраняется в БД в открытом виде.
- `STORE_PLAIN_PASSWORDS=false`
  - режим задания 6.5+: пароль хешируется bcrypt.

## База данных (SQLite, без ORM)

При старте создаются таблицы (`IF NOT EXISTS`):
- `users(id, username, password)`
- `todos(id, title, description, completed)`

Файл БД задается переменной `DB_PATH`.

## Быстрая карта API

- `POST /register` — регистрация пользователя (лимит `1/minute`).
- `POST /login` — логин и выдача JWT (лимит `5/minute`).
- `GET /login` — Basic Auth, возвращает секрет.
- `POST /todos` — создать Todo.
- `GET /todos` — список Todo.
- `GET /todos/{id}` — получить Todo по id.
- `PUT /todos/{id}` или `POST /todos/{id}` — обновить Todo.
- `DELETE /todos/{id}` — удалить Todo.
- `GET /protected_resource` — доступ только с валидным JWT и ролями `admin`/`user`.

---

## Curl-сценарии по заданиям 6.1–8.2

Во всех примерах предполагается, что сервер запущен на `http://127.0.0.1:8000`.

### 6.1 Basic Auth для `/login` (GET)

Успешный запрос:

```bash
curl -i -u basic_user:basic_password http://127.0.0.1:8000/login
```

Ожидается `200` и сообщение:
`You got my secret, welcome`.

### 6.2 Проверка 401 + `WWW-Authenticate: Basic`

Ошибка авторизации:

```bash
curl -i -u wrong:wrong http://127.0.0.1:8000/login
```

Ожидается:
- статус `401`
- заголовок `WWW-Authenticate: Basic`

### 6.3 Режимы DEV/PROD (документация)

DEV (в `.env`: `MODE=DEV`):

```bash
curl -i -u docs:docs_password http://127.0.0.1:8000/openapi.json
curl -i -u docs:docs_password http://127.0.0.1:8000/docs
```

PROD (в `.env`: `MODE=PROD`, затем перезапуск):

```bash
curl -i http://127.0.0.1:8000/openapi.json
curl -i http://127.0.0.1:8000/docs
curl -i http://127.0.0.1:8000/redoc
```

Во всех трех случаях в PROD ожидается `404`.

### 6.4 Хеширование пароля (PassLib + bcrypt)

1) Убедитесь, что:

```bash
grep STORE_PLAIN_PASSWORDS .env
```

должно быть `STORE_PLAIN_PASSWORDS=false`.

2) Зарегистрируйте пользователя:

```bash
curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d '{"username":"user_hashed","password":"secret123"}'
```

Ожидается сообщение про `hashed password storage`.

### 6.5 Защита от тайминг-атак (`secrets.compare_digest`)

Функционально проверяется корректной/некорректной авторизацией (сравнение логина/пароля в коде выполняется через безопасное сравнение):

```bash
curl -i -X POST http://127.0.0.1:8000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"user_hashed","password":"secret123"}'

curl -i -X POST http://127.0.0.1:8000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"user_hashed","password":"wrong"}'
```

### 6.6 Rate Limiting (`slowapi`)

`/register` — `1/minute`:

```bash
USER="rl_$(date +%s)"

curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$USER\",\"password\":\"1234\"}"

curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$USER\",\"password\":\"1234\"}"
```

Второй запрос в ту же минуту должен дать `429`.

`/login` — `5/minute`:

```bash
for i in {1..6}; do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:8000/login \
    -H "Content-Type: application/json" \
    -d '{"username":"user_hashed","password":"secret123"}'
done
```

Ожидается, что один из последних запросов вернет `429`.

### 7.1 SQLite + чистый SQL (регистрация пользователя)

```bash
curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d '{"username":"sql_user","password":"sql_pass"}'
```

### 7.2 CRUD Todo: создание и чтение

Создание:

```bash
curl -i -X POST http://127.0.0.1:8000/todos \
  -H "Content-Type: application/json" \
  -d '{"title":"Купить молоко","description":"2 литра","completed":false}'
```

Список:

```bash
curl -i http://127.0.0.1:8000/todos
```

Получение по ID:

```bash
curl -i http://127.0.0.1:8000/todos/1
```

### 7.3 CRUD Todo: обновление (`PUT` и `POST`)

Через `PUT`:

```bash
curl -i -X PUT http://127.0.0.1:8000/todos/1 \
  -H "Content-Type: application/json" \
  -d '{"title":"Купить хлеб","description":"цельнозерновой","completed":true}'
```

Через `POST`:

```bash
curl -i -X POST http://127.0.0.1:8000/todos/1 \
  -H "Content-Type: application/json" \
  -d '{"title":"Купить яйца","description":"10 штук","completed":false}'
```

### 7.4 CRUD Todo: удаление

```bash
curl -i -X DELETE http://127.0.0.1:8000/todos/1
```

### 8.1 Регистрация с открытым паролем (демо-режим)

1) Поставьте в `.env`:

```env
STORE_PLAIN_PASSWORDS=true
```

2) Перезапустите сервер и выполните:

```bash
curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d '{"username":"plain_user","password":"plain_pass"}'
```

Ожидается сообщение про `plain password storage`.

### 8.2 JWT + RBAC (`admin`, `user`, `guest`)

1) Подготовьте пользователей (из-за лимита `1/minute` на `/register` делайте паузу ~60 сек между регистрациями):

```bash
curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"adminpass"}'

# подождите 60 секунд
curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d '{"username":"student","password":"studentpass"}'

# подождите 60 секунд
curl -i -X POST http://127.0.0.1:8000/register \
  -H "Content-Type: application/json" \
  -d '{"username":"guest","password":"guestpass"}'
```

2) Проверьте, что в `.env` есть роли:

```env
ADMIN_USERS=admin
GUEST_USERS=guest
```

После изменения `.env` перезапустите сервер.

3) Получите JWT для `admin`:

```bash
curl -s -X POST http://127.0.0.1:8000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"adminpass"}'
```

4) Скопируйте `access_token` и вызовите защищенный ресурс:

```bash
TOKEN="<PASTE_ACCESS_TOKEN>"
curl -i http://127.0.0.1:8000/protected_resource \
  -H "Authorization: Bearer $TOKEN"
```

5) Аналогично проверьте `student` (должен получить `200`) и `guest` (должен получить `403`):

```bash
curl -s -X POST http://127.0.0.1:8000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"student","password":"studentpass"}'

curl -s -X POST http://127.0.0.1:8000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"guest","password":"guestpass"}'
```

Ожидаемое поведение:
- `admin` и обычный `user` получают `200`.
- `guest` получает `403`.
- невалидный/просроченный токен -> `401`.

---

## Мини-чеклист перед сдачей

1. `MODE` выставлен корректно (`DEV` для демонстрации docs-защиты, `PROD` для скрытия docs).
2. Проверены лимиты `/register` и `/login`.
3. Проверены оба варианта хранения пароля (`STORE_PLAIN_PASSWORDS=true/false`).
4. Проверен доступ к `/protected_resource` для ролей `admin/user/guest`.
5. Проверен полный CRUD по `/todos`.

## Полезные замечания

- При первом запуске таблицы создаются автоматически на событии `startup`.
- Если меняете `.env`, перезапускайте сервер.
- Для роли `admin` добавьте username в `ADMIN_USERS`, для `guest` — в `GUEST_USERS` (через запятую).
