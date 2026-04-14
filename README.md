# 📝 Менеджер заметок — PWA

> Учебный проект по курсу «Frontend + Backend разработка»  
> Практики №13–18 · Progressive Web App

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-brightgreen)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

## 📋 Описание

Полнофункциональное Progressive Web App (PWA) для управления личными заметками с:

- **App Shell** — мгновенная загрузка интерфейса из кэша Service Worker
- **Офлайн-режим** — приложение работает без интернета (стратегии Cache First / Network First)
- **Push-уведомления** — напоминания через Web Push API с кнопкой «Отложить на 5 мин»
- **WebSocket** — уведомления в реальном времени (Socket.io) при добавлении заметок
- **Установка на устройство** — кнопка «Установить» в Nav Bar

## 🚀 Быстрый старт

### 1. Установка зависимостей

```bash
git clone https://github.com/<your-username>/notes-pwa.git
cd notes-pwa
npm install
```

### 2. Генерация VAPID-ключей (Push-уведомления)

```bash
npx web-push generate-vapid-keys --urlsafe-base64
```

Вывод будет примерно таким:

```
Public Key:
BNi4...

Private Key:
abc1...
```

Откройте `server.js` и замените значения:

```js
const VAPID_PUBLIC_KEY  = 'BNi4...ваш_публичный_ключ...';
const VAPID_PRIVATE_KEY = 'abc1...ваш_приватный_ключ...';
const VAPID_SUBJECT     = 'mailto:you@example.com'; // ваш email
```

> **Альтернатива:** создайте файл `.env` (он уже в `.gitignore`):
> ```
> VAPID_PUBLIC_KEY=BNi4...
> VAPID_PRIVATE_KEY=abc1...
> VAPID_SUBJECT=mailto:you@example.com
> PORT=3000
> ```
> И установите `dotenv` (`npm i dotenv`), добавив в начало `server.js`:
> ```js
> require('dotenv').config();
> ```

### 3. Запуск

```bash
npm start          # production
npm run dev        # с auto-reload (nodemon)
```

Откройте браузер: **http://localhost:3000**

---

## 🔒 Локальный HTTPS с mkcert

Push-уведомления требуют HTTPS (или `localhost`). На `localhost` всё работает без сертификата. Для тестирования с реальным доменом:

### Установка mkcert

```bash
# macOS
brew install mkcert
mkcert -install

# Windows (через Chocolatey)
choco install mkcert
mkcert -install

# Linux
sudo apt install libnss3-tools
sudo curl -JLO "https://dl.filippo.io/mkcert/latest?for=linux/amd64"
chmod +x mkcert-v*-linux-amd64
sudo mv mkcert-v*-linux-amd64 /usr/local/bin/mkcert
mkcert -install
```

### Генерация сертификатов

Из корня проекта:

```bash
mkcert localhost
```

Будут созданы файлы `localhost.pem` и `localhost-key.pem`.  
Сервер автоматически обнаружит их и запустится по **HTTPS**.

```bash
npm start
# → 🚀 Сервер запущен: https://localhost:3000
```

> **Важно:** файлы `*.pem` указаны в `.gitignore` — не коммитьте приватные ключи.

---

## 📁 Структура файлов

```
13.18/
├── index.html          ← App Shell: навигация, каркас, стили
├── app.js              ← PWA логика: заметки, SW, Push, Socket.io
├── sw.js               ← Service Worker (Cache First / Network First)
├── manifest.json       ← Web App Manifest
├── server.js           ← Node.js/Express: API, Socket.io, web-push
├── package.json
├── .gitignore
├── README.md
├── content/
│   ├── home.html       ← Фрагмент: форма + список заметок
│   └── about.html      ← Фрагмент: информация о приложении
└── icons/
    ├── icon-16.svg
    ├── icon-32.svg
    ├── icon-192.svg    ← Maskable icon (любой/маскируемый)
    └── icon-512.svg    ← Maskable icon
```

---

## 🌐 API-эндпоинты

| Метод | URL | Описание |
|-------|-----|----------|
| `GET`  | `/api/vapid-public-key` | Публичный VAPID-ключ для клиента |
| `POST` | `/api/subscribe`        | Регистрация push-подписки |
| `POST` | `/api/notes`            | Создание заметки (WebSocket broadcast + планирование Push) |
| `POST` | `/api/snooze`           | Отсрочка push-уведомления на 5 минут |

### Пример: создание заметки

```json
POST /api/notes
Content-Type: application/json

{
  "id": "uuid-v4",
  "title": "Купить продукты",
  "text": "Молоко, хлеб, яйца",
  "remindAt": "2026-04-11T10:00:00"
}
```

### Пример: отсрочка уведомления

```json
POST /api/snooze
Content-Type: application/json

{ "noteId": "uuid-v4" }
```

---

## ✅ Чеклист перед сдачей в СДО

### Установка PWA

1. Откройте `http://localhost:3000` в **Chrome или Edge**
2. В адресной строке или Nav Bar появится кнопка «Установить»
3. Нажмите — приложение откроется в отдельном окне без браузерного UI

### Офлайн-тест

1. Откройте приложение, добавьте 1–2 заметки
2. DevTools → Network → **Offline**
3. Обновите страницу → приложение загружается ✔
4. Заметки видны (из localStorage) ✔
5. Форма добавления работает (заметка сохраняется локально) ✔

### WebSocket-тест (реальное время)

1. Откройте **две вкладки**: обе на `http://localhost:3000`
2. В первой вкладке добавьте заметку
3. На **второй вкладке** должно всплыть Toast-уведомление: «📌 Новая заметка: «...»» ✔

### Push-уведомления (тест Snooze)

1. Убедитесь что VAPID-ключи настроены
2. При первом открытии приложения дайте разрешение на уведомления
3. Создайте заметку с временем напоминания **через 1–2 минуты**
4. **Закройте вкладку**
5. Через заданное время придёт системное уведомление с кнопками:
   - **«⏰ Отложить на 5 мин»** → сервер переносит таймер на +5 мин ✔
   - **«📝 Открыть приложение»** → открывает приложение ✔

---

## 🔧 Технологии

| Технология | Версия | Назначение |
|------------|--------|------------|
| Node.js    | ≥ 18   | Сервер |
| Express    | ^4.18  | HTTP API |
| Socket.io  | ^4.7   | WebSocket (реальное время) |
| web-push   | ^3.6   | Push-уведомления |
| Chota CSS  | latest | UI-фреймворк (CDN) |
| Service Worker | — | Кэш, Push, offline |

---

## 📚 Реализованные концепции PWA

| Концепция | Файл | Описание |
|-----------|------|----------|
| App Shell | `index.html` + `sw.js` | Мгновенная загрузка каркаса |
| Cache First | `sw.js` | Статика — всегда из кэша |
| Network First | `sw.js` | API — сначала сеть, потом кэш |
| Manifest | `manifest.json` | Метаданные, иконки, shortcut |
| Push API | `app.js` + `server.js` | Подписка + отправка уведомлений |
| Snooze | `sw.js` + `server.js` | Отсрочка через `notificationclick` |
| Socket.io | `app.js` + `server.js` | Broadcast при создании заметки |
| localStorage | `app.js` | Хранение заметок на клиенте |
| Install prompt | `app.js` | `beforeinstallprompt` + кнопка |
| Offline detection | `app.js` | `online`/`offline` events |

---

## 📝 Лицензия

MIT — свободно используйте для учёбы и личных проектов.
