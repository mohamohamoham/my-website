// WaterDrop - enhanced edition
// Features:
// - Cup SVG fill animation
// - Reminders via Notifications + WebAudio chime + vibration
// - Tip of the Day (auto-move to previous after 24h)
// - LocalStorage persistence (works offline)

// ---------- Helpers ----------
const $ = id => document.getElementById(id);
const now = () => new Date();
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- State and persistence ----------
const LS_KEY = 'waterdrop_state_v1';

let state = {
  date: todayStr(),
  drank: 0,
  log: [], // timestamps of drinks
  goal: 8,
  interval: 60,
  remindersOn: false,
  tipOfDay: null, // {text: "...", ts: 169...}
  prevTips: [] // array of {text, ts}
};

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    // if stored date not today, keep drank/log but leave date handling to checkReset
    state = Object.assign(state, parsed);
  } catch (e) {
    console.warn('load error', e);
  }
}

function saveState() {
  localStorage.setItem(LS_KEY, JSON.stringify(state));
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`;
}

// ---------- UI refs ----------
const drankEl = $('drank');
const drankSmall = $('drankSmall');
const goalEl = $('goal');
const progressFill = $('progressFill');
const waterRect = document.getElementById('waterRect');
const addCupBtn = $('addCup');
const undoCupBtn = $('undoCup');
const resetDayBtn = $('resetDay');
const intervalIn = $('interval');
const dailyGoalIn = $('dailyGoal');
const startBtn = $('startReminders');
const stopBtn = $('stopReminders');
const lastTimeEl = $('lastTime');
const tipBox = $('tipBox');
const tipInput = $('tipInput');
const setTipBtn = $('setTip');
const prevTipsBtn = $('prevTipsBtn');
const modal = $('modal');
const prevList = $('prevList');
const closeModal = $('closeModal');
const clearPrev = $('clearPrev');

let reminderTimer = null;
let chimeCtx = null;

// ---------- Init ----------
loadState();
checkTipExpiry(); // move tip if older than 24h
applyStateToUI();
requestNotificationPermission();
setupAudio();

// ---------- Functions: UI updates ----------
function applyStateToUI() {
  // date reset handling
  if (state.date !== todayStr()) {
    // keep historical data? We'll reset drank/log while keeping tips and settings
    state.date = todayStr();
    state.drank = 0;
    state.log = [];
    saveState();
  }

  drankEl.textContent = state.drank;
  drankSmall.textContent = state.drank;
  goalEl.textContent = state.goal || 8;
  intervalIn.value = state.interval || 60;
  dailyGoalIn.value = state.goal || 8;

  const pct = Math.min(100, Math.round((state.drank / Math.max(1, state.goal)) * 100));
  progressFill.style.width = pct + '%';

  // animate waterRect: y position = map pct to rect y (SVG viewBox height 260)
  const maxY = 260; // starting bottom
  const waterHeight = Math.round((pct / 100) * 260);
  waterRect.setAttribute('y', 260 - waterHeight);
  waterRect.setAttribute('height', waterHeight);

  // last time
  lastTimeEl.textContent = state.log.length ? new Date(state.log[state.log.length-1]).toLocaleTimeString() : '—';

  // tip
  if (state.tipOfDay && state.tipOfDay.text) {
    tipBox.textContent = state.tipOfDay.text;
  } else {
    tipBox.textContent = 'No tip set yet — add one below.';
  }

  // reminders
  if (state.remindersOn) {
    startReminders();
  } else {
    stopReminders();
  }

  saveState();
}

// ---------- Actions ----------
addCupBtn.addEventListener('click', () => {
  state.drank += 1;
  state.log.push(new Date().toISOString());
  applyStateToUI();
  playChime();
  vibrateIfPossible();
});

undoCupBtn.addEventListener('click', () => {
  if (state.log.length > 0) {
    state.log.pop();
    state.drank = Math.max(0, state.drank - 1);
    applyStateToUI();
  }
});

resetDayBtn.addEventListener('click', () => {
  if (confirm('Reset today\'s count?')) {
    state.drank = 0;
    state.log = [];
    applyStateToUI();
  }
});

$('saveSettings')?.addEventListener?.('click', () => {
  saveSettings();
});

// save settings by clicking start or Save changes on inputs
startBtn.addEventListener('click', () => {
  saveSettings();
  state.remindersOn = true;
  applyStateToUI();
});

stopBtn.addEventListener('click', () => {
  state.remindersOn = false;
  applyStateToUI();
  stopReminders();
});

function saveSettings() {
  const interval = parseInt(intervalIn.value) || 60;
  const goal = parseInt(dailyGoalIn.value) || 8;
  state.interval = interval;
  state.goal = goal;
  saveState();
  applyStateToUI();
}

// ---------- Reminders ----------
async function requestNotificationPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch (e) {}
  }
}

function startReminders() {
  stopReminders();
  const ms = Math.max(5, state.interval || 60) * 60 * 1000;
  // immediate reminder when starting:
  // showReminder();
  reminderTimer = setInterval(showReminder, ms);
  state.remindersOn = true;
  saveState();
}

function stopReminders() {
  if (reminderTimer) clearInterval(reminderTimer);
  reminderTimer = null;
  state.remindersOn = false;
  saveState();
}

function showReminder() {
  const text = "Time to drink a glass of water 💧";
  if ('Notification' in window && Notification.permission === 'granted') {
    const n = new Notification('WaterDrop', { body: text, tag: 'waterdrop-reminder', renotify: true });
    n.onclick = () => window.focus();
  } else {
    // fallback
    alert(text);
  }
  playChime();
  vibrateIfPossible();
}

// ---------- Audio (simple chime via WebAudio) ----------
function setupAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    chimeCtx = new AudioCtx();
  } catch (e) {
    chimeCtx = null;
  }
}

function playChime() {
  if (!chimeCtx) return;
  try {
    const t0 = chimeCtx.currentTime;
    const osc = chimeCtx.createOscillator();
    const gain = chimeCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, t0);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(0.15, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.6);
    osc.connect(gain);
    gain.connect(chimeCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.7);
  } catch (e) { console.warn('audio fail', e); }
}

function vibrateIfPossible() {
  if (navigator.vibrate) navigator.vibrate([150, 70, 150]);
}

// ---------- Tips management ----------
setTipBtn.addEventListener('click', () => {
  const text = tipInput.value.trim();
  if (!text) { alert('Type a tip first'); return; }
  state.tipOfDay = { text, ts: Date.now() };
  tipInput.value = '';
  applyStateToUI();
  saveState();
  alert('Tip set for today ✅');
});

prevTipsBtn.addEventListener('click', () => {
  openPrevModal();
});

closeModal.addEventListener('click', () => closePrevModal());
clearPrev.addEventListener('click', () => {
  if (confirm('Clear all previous tips?')) {
    state.prevTips = [];
    saveState();
    renderPrevList();
  }
});

function checkTipExpiry() {
  if (!state.tipOfDay) return;
  const age = Date.now() - (state.tipOfDay.ts || 0);
  if (age >= DAY_MS) {
    // move to prevTips
    state.prevTips.unshift(Object.assign({}, state.tipOfDay));
    // keep prevTips length reasonable
    if (state.prevTips.length > 200) state.prevTips.pop();
    state.tipOfDay = null;
    saveState();
  }
}

function openPrevModal() {
  renderPrevList();
  modal.setAttribute('aria-hidden', 'false');
}

function closePrevModal() {
  modal.setAttribute('aria-hidden', 'true');
}

function renderPrevList() {
  prevList.innerHTML = '';
  if (!state.prevTips.length) {
    prevList.innerHTML = '<div class="prev-item">No previous tips yet.</div>';
    return;
  }
  state.prevTips.forEach(t => {
    const d = new Date(t.ts).toLocaleString();
    const el = document.createElement('div');
    el.className = 'prev-item';
    el.innerHTML = `<div style="font-size:14px">${escapeHtml(t.text)}</div><div style="font-size:12px;color:var(--muted);margin-top:6px">${d}</div>`;
    prevList.appendChild(el);
  });
}

// minimal escaping
function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }

// ---------- Auto-check timers ----------
setInterval(() => {
  // reset day at midnight
  if (state.date !== todayStr()) {
    state.date = todayStr();
    state.drank = 0;
    state.log = [];
    saveState();
    applyStateToUI();
  }
  // check tip expiry
  if (state.tipOfDay) {
    const age = Date.now() - state.tipOfDay.ts;
    if (age >= DAY_MS) {
      state.prevTips.unshift(Object.assign({}, state.tipOfDay));
      state.tipOfDay = null;
      saveState();
      applyStateToUI();
    }
  }
}, 60 * 1000);

// ---------- final apply ----------
applyStateToUI();
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(() => console.log('✅ Service Worker Registered'))
      .catch(err => console.error('❌ Service Worker Error:', err));
  });
}