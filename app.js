'use strict';

// ═══════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════

const NOTES_STORAGE_KEY = 'pwa_notes_v1';
const REMINDER_GRACE_MS = 60 * 1000;

const PAGES = {
  home:  '/content/home.html',
  about: '/content/about.html',
};

const localReminderTimers = new Map();
const shownReminderIds = new Set();

// ═══════════════════════════════════════════════════════════════════════════
// SERVICE WORKER REGISTRATION
// ═══════════════════════════════════════════════════════════════════════════

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    console.warn('[App] Service Workers not supported');
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    console.log('[App] SW registered, scope:', registration.scope);
    return registration;
  } catch (err) {
    console.error('[App] SW registration failed:', err);
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// PUSH NOTIFICATIONS
// ═══════════════════════════════════════════════════════════════════════════

/** Base64url → Uint8Array (required for applicationServerKey) */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw     = atob(base64);
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

async function subscribeToPush(registration) {
  if (!('PushManager' in window)) {
    console.warn('[App] Push not supported by this browser');
    return;
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      console.warn('[App] Notification permission denied');
      showToast('Разрешите уведомления в браузере, иначе напоминания не придут');
      return;
    }

    // Fetch VAPID public key from server
    const res = await fetch('/api/vapid-public-key');
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    const { publicKey } = await res.json();

    if (!publicKey || publicKey.startsWith('YOUR_VAPID')) {
      console.warn('[App] VAPID keys not configured — push disabled. See README.');
      showToast('Push пока не настроен на сервере (VAPID ключи отсутствуют)');
      return;
    }

    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      // Already subscribed — re-send to server in case it restarted
      await sendSubscriptionToServer(existing);
      return;
    }

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });

    await sendSubscriptionToServer(subscription);
    console.log('[App] Push subscription created');
  } catch (err) {
    console.error('[App] Push subscription failed:', err);
    if (err && (err.name === 'AbortError' || err.name === 'NotAllowedError')) {
      showToast('Push-подписка не создана. В Chrome инкогнито push не поддерживается: откройте обычное окно браузера.');
    }
  }
}

async function showSystemReminderNotification(title, body, noteId) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const safeTitle = title || 'Заметка';
  const safeBody  = body || 'Время выполнить задачу!';
  const fullTitle = `⏰ Напоминание: ${safeTitle}`;

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      await registration.showNotification(fullTitle, {
        body: safeBody,
        icon: '/icons/icon-192.svg',
        badge: '/icons/icon-32.svg',
        tag: `reminder-local-${noteId || Date.now()}`,
        renotify: true,
        data: { url: window.location.origin },
      });
      return;
    }
  } catch (err) {
    console.warn('[App] SW showNotification failed:', err);
  }

  try {
    new Notification(fullTitle, {
      body: safeBody,
      icon: '/icons/icon-192.svg',
      tag: `reminder-local-${noteId || Date.now()}`,
    });
  } catch (err) {
    console.warn('[App] Notification constructor failed:', err);
  }
}

async function sendSubscriptionToServer(subscription) {
  await fetch('/api/subscribe', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(subscription),
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// NOTES — LocalStorage CRUD
// ═══════════════════════════════════════════════════════════════════════════

function loadNotes() {
  try {
    return JSON.parse(localStorage.getItem(NOTES_STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

function persistNotes(notes) {
  localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
}

function createNote({ title, text, remindAt }) {
  const note = {
    id:        crypto.randomUUID(),
    title:     title.trim(),
    text:      text.trim(),
    remindAt:  remindAt || null,
    createdAt: new Date().toISOString(),
  };
  const notes = loadNotes();
  notes.unshift(note);
  persistNotes(notes);
  return note;
}

function removeNote(id) {
  persistNotes(loadNotes().filter(n => n.id !== id));
}

function calculateReminderDelay(remindAt) {
  const remindAtMs = new Date(remindAt).getTime();
  if (Number.isNaN(remindAtMs)) return null;

  let delay = remindAtMs - Date.now();
  if (delay < 0 && delay >= -REMINDER_GRACE_MS) {
    delay = 1000;
  }
  return delay;
}

function showReminderFeedback(noteId, title, body) {
  const reminderId = noteId || `fallback-${title}-${body}`;
  if (shownReminderIds.has(reminderId)) return;

  shownReminderIds.add(reminderId);
  setTimeout(() => shownReminderIds.delete(reminderId), 60 * 1000);

  showToast(`⏰ Напоминание: «${title || 'Заметка'}»`, 7000);
  void showSystemReminderNotification(title, body, noteId);
}

function scheduleLocalReminder(note) {
  if (!note?.id) return;

  if (localReminderTimers.has(note.id)) {
    clearTimeout(localReminderTimers.get(note.id));
    localReminderTimers.delete(note.id);
  }

  if (!note.remindAt) return;

  const delay = calculateReminderDelay(note.remindAt);
  if (delay === null || delay < 0) return;

  const timer = setTimeout(() => {
    showReminderFeedback(note.id, note.title, note.text || 'Время выполнить задачу!');
    localReminderTimers.delete(note.id);
  }, delay);

  localReminderTimers.set(note.id, timer);
}

function syncLocalReminderTimers(notes) {
  const activeIds = new Set(notes.map(note => note.id));

  for (const [id, timer] of localReminderTimers.entries()) {
    if (!activeIds.has(id)) {
      clearTimeout(timer);
      localReminderTimers.delete(id);
    }
  }

  notes.forEach(scheduleLocalReminder);
}

// ── HTML escaping ────────────────────────────────────────────────────────────
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Render notes list ────────────────────────────────────────────────────────
function renderNotes() {
  const container = document.getElementById('notes-list');
  if (!container) return;

  const notes = loadNotes();
  syncLocalReminderTimers(notes);

  if (notes.length === 0) {
    container.innerHTML = `
      <div style="text-align:center;padding:2rem 0;color:#aaa">
        <div style="font-size:2.5rem;margin-bottom:0.5rem">📋</div>
        <p>Нет заметок. Добавьте первую!</p>
      </div>`;
    return;
  }

  container.innerHTML = notes.map(note => `
    <div class="card note-card" data-id="${esc(note.id)}">
      <div class="note-header">
        <strong>${esc(note.title)}</strong>
        <button class="btn-delete" data-id="${esc(note.id)}" aria-label="Удалить заметку">✕</button>
      </div>
      ${note.text ? `<p class="note-body">${esc(note.text)}</p>` : ''}
      <div class="note-meta">
        <span>🕐 ${new Date(note.createdAt).toLocaleString('ru-RU')}</span>
        ${note.remindAt
          ? `&nbsp;·&nbsp;<span class="remind-badge">⏰ ${new Date(note.remindAt).toLocaleString('ru-RU')}</span>`
          : ''}
      </div>
    </div>
  `).join('');

  // Bind delete buttons
  container.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', () => {
      removeNote(btn.dataset.id);
      renderNotes();
    });
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// APP SHELL — dynamic page loading (Практика №15)
// ═══════════════════════════════════════════════════════════════════════════

async function loadPage(pageName) {
  const pageUrl = PAGES[pageName];
  if (!pageUrl) return;

  const container = document.getElementById('app-content');

  // Skeleton placeholder while fetching
  container.innerHTML = `
    <div style="padding:1rem 0">
      <div class="skeleton" style="height:22px;width:50%;margin-bottom:1rem"></div>
      <div class="skeleton" style="height:160px;margin-bottom:1rem"></div>
      <div class="skeleton" style="height:22px;width:30%"></div>
    </div>`;

  try {
    const response = await fetch(pageUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    container.innerHTML = await response.text();
  } catch (err) {
    container.innerHTML = `
      <div class="card" style="border-left:4px solid #e74c3c;padding:1rem">
        <strong>Не удалось загрузить страницу</strong>
        <p style="color:#999;margin:0.4rem 0 0">${navigator.onLine ? err.message : 'Нет соединения с интернетом'}</p>
      </div>`;
    return;
  }

  // Update active nav link
  document.querySelectorAll('[data-page]').forEach(link => {
    link.classList.toggle('active', link.dataset.page === pageName);
  });

  // Page-specific initialisation
  if (pageName === 'home') initHomePage();
}

// ── Home page logic ──────────────────────────────────────────────────────────
function initHomePage() {
  renderNotes();

  const form = document.getElementById('note-form');
  if (!form) return;

  // Set minimum datetime to now
  const dtInput = document.getElementById('note-remind');
  if (dtInput) {
    const pad  = n => String(n).padStart(2, '0');
    const now  = new Date();
    const local = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}` +
                  `T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    dtInput.min = local;
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();

    const title    = document.getElementById('note-title').value.trim();
    const text     = document.getElementById('note-text').value.trim();
    const remindAt = document.getElementById('note-remind').value;

    if (!title) {
      document.getElementById('note-title').focus();
      return;
    }

    const note = createNote({ title, text, remindAt });
    renderNotes();
    form.reset();
    showToast(`Заметка «${note.title}» добавлена`);

    // Notify server: WebSocket broadcast + push scheduling
    try {
      const res = await fetch('/api/notes', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(note),
      });
      if (!res.ok) throw new Error(`Server ${res.status}`);
    } catch (err) {
      console.warn('[App] Could not notify server:', err.message);
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// TOAST NOTIFICATIONS
// ═══════════════════════════════════════════════════════════════════════════

function showToast(message, duration = 4000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('fade-out');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  }, duration);
}

// ═══════════════════════════════════════════════════════════════════════════
// SOCKET.IO — real-time WebSocket events
// ═══════════════════════════════════════════════════════════════════════════

function initSocket() {
  if (typeof io === 'undefined') {
    console.warn('[App] Socket.io not available (server offline?)');
    return;
  }

  const socket = io({ reconnectionAttempts: 5 });

  socket.on('connect', () => console.log('[App] Socket connected:', socket.id));
  socket.on('disconnect', reason => console.log('[App] Socket disconnected:', reason));

  // Real-time notification: another client added a note
  socket.on('taskAdded', ({ title, id }) => {
    // Don't toast for our own notes (match by title in localStorage)
    const ours = loadNotes().find(n => n.id === id);
    if (ours) return; // we created it — already shown local toast

    showToast(`📌 Новая заметка: «${title}»`);
  });

  socket.on('reminderDue', ({ noteId, title, body }) => {
    const ours = loadNotes().find(n => n.id === noteId);
    const reminderTitle = ours?.title || title || 'Заметка';
    const reminderBody = ours?.text || body || 'Время выполнить задачу!';
    showReminderFeedback(noteId, reminderTitle, reminderBody);
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// OFFLINE DETECTION
// ═══════════════════════════════════════════════════════════════════════════

function initOfflineDetection() {
  const update = () => {
    document.body.classList.toggle('is-offline', !navigator.onLine);
    if (!navigator.onLine) showToast('⚡ Офлайн-режим включён');
    else                    showToast('✅ Соединение восстановлено');
  };

  window.addEventListener('online',  update);
  window.addEventListener('offline', update);

  // Initial state (no toast on page load)
  document.body.classList.toggle('is-offline', !navigator.onLine);
}

// ═══════════════════════════════════════════════════════════════════════════
// PWA INSTALL BUTTON (beforeinstallprompt)
// ═══════════════════════════════════════════════════════════════════════════

function initInstallButton() {
  let deferredPrompt = null;
  const btn = document.getElementById('install-btn');
  if (!btn) return;

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    btn.style.display = 'inline-block';
  });

  btn.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    console.log('[App] Install prompt outcome:', outcome);
    deferredPrompt = null;
    btn.style.display = 'none';
  });

  window.addEventListener('appinstalled', () => {
    btn.style.display = 'none';
    deferredPrompt = null;
    showToast('🎉 Приложение успешно установлено!');
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// NAVIGATION (hash router)
// ═══════════════════════════════════════════════════════════════════════════

function initNavigation() {
  document.querySelectorAll('[data-page]').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault();
      const page = link.dataset.page;
      window.location.hash = page;
      loadPage(page);
    });
  });

  window.addEventListener('hashchange', () => {
    const page = window.location.hash.slice(1);
    if (PAGES[page]) loadPage(page);
  });
}

function getInitialPage() {
  const hash = window.location.hash.slice(1);
  return PAGES[hash] ? hash : 'home';
}

// ═══════════════════════════════════════════════════════════════════════════
// BOOT
// ═══════════════════════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', async () => {
  initNavigation();
  initOfflineDetection();
  initInstallButton();
  initSocket();

  // Load first page (App Shell pattern: shell instant, content dynamic)
  await loadPage(getInitialPage());

  // Register SW and set up push subscription after shell is ready
  const registration = await registerServiceWorker();
  if (registration) {
    await navigator.serviceWorker.ready;
    subscribeToPush(registration);
  }
});
