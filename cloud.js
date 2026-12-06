/* Облачная синхронизация через Supabase REST API.
   Работает без внешних библиотек. При отсутствии сети приложение
   продолжает работать локально (localStorage), облако — как синхронизация. */

const CLOUD_SESSION_KEY = 'stroyUchet.cloudSession';
let cloudOnline = false;

function cloudEnabled() {
  return typeof SUPABASE_URL !== 'undefined' && !!SUPABASE_URL && !!SUPABASE_KEY;
}

function cloudGetSession() {
  try {
    return JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY) || 'null');
  } catch (e) {
    return null;
  }
}

function cloudSetSession(session) {
  if (session) localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(CLOUD_SESSION_KEY);
}

async function cloudRequest(path, options = {}) {
  const session = cloudGetSession();
  const headers = {
    'apikey': SUPABASE_KEY,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (session && session.access_token) {
    headers['Authorization'] = 'Bearer ' + session.access_token;
  }
  const response = await fetch(SUPABASE_URL + path, { ...options, headers });
  return response;
}

/* ---------- Вход / регистрация / выход ---------- */

async function cloudSignIn(email, password) {
  const response = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { 'apikey': SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email, password: password })
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error_description || data.msg || 'Неверный email или пароль.');
  }
  const session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    user: data.user
  };
  cloudSetSession(session);
  return session;
}

async function cloudSignUp(email, password) {
  const response = await fetch(SUPABASE_URL + '/auth/v1/signup', {
    method: 'POST',
    headers: { 'apikey': SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email, password: password })
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error_description || data.msg || 'Не удалось создать аккаунт.');
  }
  // Если подтверждение email выключено, токен приходит сразу.
  if (data.access_token) {
    const session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      user: data.user
    };
    cloudSetSession(session);
    return session;
  }
  return null;
}

function cloudSignOut() {
  cloudSetSession(null);
}

/* ---------- Данные ---------- */

async function cloudFetchState() {
  const response = await cloudRequest('/rest/v1/app_state?select=data,updated_at&limit=1');
  if (!response.ok) throw new Error('fetch-state');
  const rows = await response.json();
  return rows && rows.length ? rows[0] : null;
}

async function cloudSaveState(stateData, updatedAt) {
  const session = cloudGetSession();
  if (!session || !session.user) return false;

  const response = await cloudRequest('/rest/v1/app_state', {
    method: 'POST',
    headers: { 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({
      id: session.user.id,
      data: stateData,
      updated_at: updatedAt || new Date().toISOString()
    })
  });
  return response.ok;
}

/* ---------- Вспомогательное ---------- */

function cloudUserEmail() {
  const session = cloudGetSession();
  return session && session.user ? session.user.email : null;
}
