'use strict';

// Optional .env support for local development (VAPID keys, PORT, etc.)
try {
  require('dotenv').config();
} catch {
  // dotenv is optional at runtime; app can still use process env.
}

const express  = require('express');
const http     = require('http');
const https    = require('https');
const fs       = require('fs');
const path     = require('path');
const { Server } = require('socket.io');
const webpush  = require('web-push');

// ═══════════════════════════════════════════════════════════════════════════
// VAPID — Push-уведомления
// ═══════════════════════════════════════════════════════════════════════════
// Генерация ключей: npx web-push generate-vapid-keys --urlsafe-base64
// Замените значения ниже или используйте переменные окружения (.env / export):
//   VAPID_PUBLIC_KEY=...
//   VAPID_PRIVATE_KEY=...
// ═══════════════════════════════════════════════════════════════════════════

const VAPID_PUBLIC_KEY  = process.env.VAPID_PUBLIC_KEY  || 'YOUR_VAPID_PUBLIC_KEY_HERE';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || 'YOUR_VAPID_PRIVATE_KEY_HERE';
const VAPID_SUBJECT     = process.env.VAPID_SUBJECT     || 'mailto:student@example.com';

// Настраиваем web-push только при наличии реальных ключей
let pushEnabled = false;
if (!VAPID_PUBLIC_KEY.startsWith('YOUR_VAPID')) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    pushEnabled = true;
    console.log('[Server] web-push configured ✔');
  } catch (err) {
    console.error('[Server] web-push config error:', err.message);
  }
} else {
  console.warn('[Server] VAPID keys not set — push notifications DISABLED.');
  console.warn('[Server] Run: npx web-push generate-vapid-keys --urlsafe-base64');
}

// ═══════════════════════════════════════════════════════════════════════════
// In-memory state (для учебного проекта достаточно)
// ═══════════════════════════════════════════════════════════════════════════

/** @type {import('web-push').PushSubscription[]} */
const subscriptions = [];

/**
 * scheduledTimers[noteId] = { timer: NodeJS.Timeout, payload: ReminderPayload }
 * @typedef {{ noteId: string, title: string, body: string }} ReminderPayload
 * @type {Map<string, { timer: NodeJS.Timeout, payload: ReminderPayload }>}
 */
const scheduledTimers = new Map();

const REMINDER_GRACE_MS = 60 * 1000; // 1 minute

/**
 * Calculate reminder delay in ms. If user saved "current minute" and a few seconds
 * already passed, fire almost immediately instead of dropping the reminder.
 * @param {string} remindAt
 * @returns {number | null} null for invalid date
 */
function calculateReminderDelay(remindAt) {
  const remindAtMs = new Date(remindAt).getTime();
  if (Number.isNaN(remindAtMs)) return null;

  let delay = remindAtMs - Date.now();
  if (delay < 0 && delay >= -REMINDER_GRACE_MS) {
    delay = 1000;
  }
  return delay;
}

/**
 * Notify connected tabs and, when configured, send Web Push to subscriptions.
 * @param {{ noteId: string, title: string, body: string }} payload
 */
async function dispatchReminder(payload) {
  io.emit('reminderDue', payload);

  if (!pushEnabled) return;

  await sendPushToAll(JSON.stringify({
    title:  `⏰ Напоминание: ${payload.title}`,
    body:   payload.body,
    noteId: payload.noteId,
  }));
}

/**
 * Schedule reminder timer for note.
 * @param {{ id: string, title: string, text?: string, remindAt: string }} note
 */
function scheduleReminder(note) {
  const delay = calculateReminderDelay(note.remindAt);

  if (delay === null) {
    console.warn(`[Server] Invalid remindAt for note "${note.title}": ${note.remindAt}`);
    return;
  }

  if (delay < 0) {
    console.warn(`[Server] remindAt is in the past for note "${note.title}", skipping reminder`);
    return;
  }

  const payload = {
    noteId: note.id,
    title: note.title,
    body: note.text || 'Время выполнить задачу!',
  };

  const timer = setTimeout(() => {
    void dispatchReminder(payload)
      .then(() => {
        console.log(`[Server] Reminder delivered for note "${note.title}" (id: ${note.id})`);
      })
      .catch(err => {
        console.error(`[Server] Reminder delivery failed for note "${note.title}":`, err.message);
      })
      .finally(() => {
        scheduledTimers.delete(note.id);
      });
  }, delay);

  if (scheduledTimers.has(note.id)) {
    clearTimeout(scheduledTimers.get(note.id).timer);
  }

  scheduledTimers.set(note.id, { timer, payload });

  const when = new Date(Date.now() + delay).toLocaleTimeString('ru-RU');
  console.log(`[Server] Reminder scheduled for "${note.title}" at ${when} (in ${Math.round(delay / 1000)}s)`);
}

// ═══════════════════════════════════════════════════════════════════════════
// EXPRESS
// ═══════════════════════════════════════════════════════════════════════════

const app = express();

// Блокируем прямой доступ к серверным файлам
const BLOCKED = ['/server.js', '/package.json', '/package-lock.json', '/.env', '/.gitignore'];
app.use((req, res, next) => {
  if (BLOCKED.includes(req.path)) return res.status(403).end();
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname)));

// ── API: VAPID public key ───────────────────────────────────────────────────
app.get('/api/vapid-public-key', (req, res) => {
  res.json({ publicKey: VAPID_PUBLIC_KEY });
});

// ── API: Push diagnostics (dev) ─────────────────────────────────────────────
app.get('/api/push-status', (req, res) => {
  res.json({
    pushEnabled,
    subscriptions: subscriptions.length,
    scheduledReminders: scheduledTimers.size,
  });
});

// ── API: Push subscription (client → server) ────────────────────────────────
app.post('/api/subscribe', (req, res) => {
  const sub = req.body;

  // Validate basic structure
  if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://')) {
    return res.status(400).json({ error: 'Invalid subscription object' });
  }

  // Deduplicate by endpoint
  const exists = subscriptions.some(s => s.endpoint === sub.endpoint);
  if (!exists) {
    subscriptions.push(sub);
    console.log(`[Server] New push subscription registered. Total: ${subscriptions.length}`);
  }

  res.json({ success: true });
});

// ── API: Create note → broadcast + schedule push ────────────────────────────
app.post('/api/notes', (req, res) => {
  const { id, title, text, remindAt } = req.body;

  if (!id || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'id and title are required' });
  }

  // 1. WebSocket broadcast — все вкладки получают уведомление
  io.emit('taskAdded', { id, title, text });
  console.log(`[Server] taskAdded broadcast: "${title}"`);

  // 2. Reminder scheduling (in-app + push if configured)
  if (remindAt) {
    scheduleReminder({ id, title, text, remindAt });
  }

  res.json({ success: true });
});

// ── API: Snooze — перенести таймер на +5 минут ──────────────────────────────
app.post('/api/snooze', (req, res) => {
  const { noteId } = req.body;

  if (!noteId || typeof noteId !== 'string') {
    return res.status(400).json({ error: 'noteId is required' });
  }

  const entry = scheduledTimers.get(noteId);
  if (!entry) {
    // Таймер истёк или не существовал — создадим повторный немедленно через 5 мин
    console.warn(`[Server] Snooze: timer not found for note ${noteId}. Re-scheduling in 5 min.`);
    // We can't re-create the payload without knowing it; return 404 and let client handle it
    return res.status(404).json({ error: 'Timer not found or already fired' });
  }

  clearTimeout(entry.timer);

  const snoozeMs = 5 * 60 * 1000; // 5 minutes
  const newTimer = setTimeout(() => {
    void dispatchReminder(entry.payload)
      .then(() => {
        console.log(`[Server] Snoozed reminder delivered for note ${noteId}`);
      })
      .catch(err => {
        console.error(`[Server] Snoozed reminder delivery failed for note ${noteId}:`, err.message);
      })
      .finally(() => {
        scheduledTimers.delete(noteId);
      });
  }, snoozeMs);

  scheduledTimers.set(noteId, { timer: newTimer, payload: entry.payload });

  const newTime = new Date(Date.now() + snoozeMs).toLocaleTimeString('ru-RU');
  console.log(`[Server] Snooze OK for ${noteId}. New time: ${newTime}`);
  res.json({ success: true, nextPushAt: new Date(Date.now() + snoozeMs).toISOString() });
});

// ─────────────────────────────────────────────────────────────────────────────
// SPA fallback: любой GET без расширения → index.html
// ─────────────────────────────────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ═══════════════════════════════════════════════════════════════════════════
// HTTP / HTTPS сервер
// Если в корне проекта лежат localhost.pem и localhost-key.pem (mkcert),
// сервер автоматически запускается по HTTPS.
// ═══════════════════════════════════════════════════════════════════════════

const PORT     = parseInt(process.env.PORT || '3000', 10);
const certFile = path.join(__dirname, 'localhost.pem');
const keyFile  = path.join(__dirname, 'localhost-key.pem');

let server;
let protocol = 'http';

if (fs.existsSync(certFile) && fs.existsSync(keyFile)) {
  server   = https.createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, app);
  protocol = 'https';
  console.log('[Server] SSL certificates found — running HTTPS');
} else {
  server = http.createServer(app);
  console.log('[Server] No SSL certificates found — running HTTP');
  console.log('[Server] For HTTPS: see README → "Локальный HTTPS с mkcert"');
}

// ═══════════════════════════════════════════════════════════════════════════
// SOCKET.IO
// ═══════════════════════════════════════════════════════════════════════════

const io = new Server(server, {
  cors: { origin: '*' },
});

io.on('connection', socket => {
  console.log(`[Socket] Client connected:    ${socket.id}`);
  socket.on('disconnect', () => {
    console.log(`[Socket] Client disconnected: ${socket.id}`);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PUSH HELPER
// ═══════════════════════════════════════════════════════════════════════════

async function sendPushToAll(payload) {
  if (!pushEnabled || subscriptions.length === 0) return;

  const expiredEndpoints = [];

  await Promise.allSettled(
    subscriptions.map(sub =>
      webpush.sendNotification(sub, payload).catch(err => {
        // 410 Gone / 404 — подписка устарела, удаляем
        if (err.statusCode === 410 || err.statusCode === 404) {
          expiredEndpoints.push(sub.endpoint);
        } else {
          console.error('[Server] Push send error:', err.message);
        }
      })
    )
  );

  // Remove expired subscriptions
  if (expiredEndpoints.length > 0) {
    for (let i = subscriptions.length - 1; i >= 0; i--) {
      if (expiredEndpoints.includes(subscriptions[i].endpoint)) {
        subscriptions.splice(i, 1);
      }
    }
    console.log(`[Server] Removed ${expiredEndpoints.length} expired subscription(s).`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// START
// ═══════════════════════════════════════════════════════════════════════════

server.listen(PORT, () => {
  console.log(`\n🚀  Сервер запущен: ${protocol}://localhost:${PORT}\n`);
});
