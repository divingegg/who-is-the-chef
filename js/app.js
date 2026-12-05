import {
  FIXED_TARGETS,
  TIER_CONFIGS,
  DEFAULT_QUICK_ITEMS,
  OIL_MODIFIERS,
  SAUCE_MODIFIERS,
  MEAL_TYPES,
  getDefaultTierForDate,
  getDefaultMealTypeByHour,
  formatChineseDate,
  getLocalTodayString,
  sumDayMacros
} from './constants.js';
import { buildDynamicRescueList } from './recipes.js';
import {
  compressImageForThumbnail,
  resizeImageForAI,
  testGeminiConnection,
  analyzeMealWithGemini,
  generateRescueMealsWithGemini
} from './gemini.js';
import { generateMonthlyMarkdown } from './markdown-sync.js';
import {
  loadSettings,
  saveSettings,
  testGitHubConnection,
  pullMonthFromGitHub,
  pushMonthToGitHub
} from './github-sync.js';

const STORAGE_MONTHS_KEY = 'chef_months_v1';
const STORAGE_QUICK_KEY = 'chef_quick_items_v1';
const STORAGE_DIRTY_KEY = 'chef_dirty_months_v1';

const state = {
  activeTab: 'today',
  selectedDate: '2026-12-05',
  calendarMonth: '2026-12',
  calendarSelectedDate: '2026-12-05',
  months: {},
  quickItems: [],
  dirtyMonths: new Set(),
  settings: loadSettings(),
  isOnline: navigator.onLine,
  isSyncing: false,
  toastTimer: null,
  // Tab 2 AI Snap draft state
  snap: {
    status: 'idle', // idle | scanning | ready | error
    errorMsg: '',
    thumbnail: '',
    aiBase64: null,
    aiMimeType: 'image/jpeg',
    textHint: '',
    hasDraft: false,
    title: '',
    mealType: getDefaultMealTypeByHour(),
    source: '外食',
    oilKey: 'normal',
    sauceKey: 'half',
    portionMult: 1.0,
    baseMacros: { kcal: 0, p: 0, c: 0, f: 0, fiber: 0 },
    manualOverride: null // null or { kcal, p, c, f, fiber }
  },
  // Tab 3 Rescue simulator state
  rescue: {
    sourceType: 'home', // home | out
    batchIndex: 0,
    aiCards: null,
    isLoadingAI: false,
    aiHint: '',
    showAiHintBox: false,
    previewMeal: null
  }
};

// ---------- Persistence & Data Helpers ----------

function loadLocalMonths() {
  try {
    const raw = localStorage.getItem(STORAGE_MONTHS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalMonths() {
  try {
    localStorage.setItem(STORAGE_MONTHS_KEY, JSON.stringify(state.months));
  } catch {
    showToast('本機儲存空間已滿，建議減少保留大圖或先同步 GitHub');
  }
}

function loadQuickItems() {
  try {
    const raw = localStorage.getItem(STORAGE_QUICK_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) && parsed.length ? parsed : [...DEFAULT_QUICK_ITEMS];
  } catch {
    return [...DEFAULT_QUICK_ITEMS];
  }
}

function saveQuickItems() {
  localStorage.setItem(STORAGE_QUICK_KEY, JSON.stringify(state.quickItems));
}

function loadDirtyMonths() {
  try {
    const raw = localStorage.getItem(STORAGE_DIRTY_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveDirtyMonths() {
  localStorage.setItem(STORAGE_DIRTY_KEY, JSON.stringify([...state.dirtyMonths]));
}

function getYearMonth(dateStr) {
  return dateStr.slice(0, 7);
}

function ensureMonth(yearMonth) {
  if (!state.months[yearMonth]) {
    state.months[yearMonth] = {
      yearMonth,
      updatedAt: new Date().toISOString(),
      days: {}
    };
  }
  return state.months[yearMonth];
}

function getDayRecord(dateStr) {
  const ym = getYearMonth(dateStr);
  const month = ensureMonth(ym);
  if (!month.days[dateStr]) {
    month.days[dateStr] = {
      tier: getDefaultTierForDate(dateStr),
      activityNote: '',
      waterMl: 0,
      meals: []
    };
  }
  return month.days[dateStr];
}

function markMonthDirty(yearMonth) {
  ensureMonth(yearMonth).updatedAt = new Date().toISOString();
  state.dirtyMonths.add(yearMonth);
  saveLocalMonths();
  saveDirtyMonths();
  updateSyncBadge();
  scheduleAutoSync(yearMonth);
}

let autoSyncTimer = null;
function scheduleAutoSync(yearMonth) {
  if (!state.settings.githubToken || !state.settings.githubRepo || !state.isOnline) {
    return;
  }
  clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    syncDirtyMonths(true);
  }, 1500);
}

async function syncDirtyMonths(silent = false) {
  if (state.isSyncing) return;
  if (!state.settings.githubToken || !state.settings.githubRepo) {
    if (!silent) showToast('請先在設定填入 GitHub Token 與 Repo');
    return;
  }
  if (!state.isOnline) {
    if (!silent) showToast('目前離線中，已暫存於手機本機');
    return;
  }

  const targets = state.dirtyMonths.size
    ? [...state.dirtyMonths]
    : [getYearMonth(state.selectedDate)];

  state.isSyncing = true;
  updateSyncBadge();

  try {
    for (const ym of targets) {
      const monthData = ensureMonth(ym);
      const md = generateMonthlyMarkdown(ym, monthData);
      await pushMonthToGitHub({
        githubToken: state.settings.githubToken,
        githubRepo: state.settings.githubRepo,
        githubBranch: state.settings.githubBranch,
        yearMonth: ym,
        monthData,
        markdownText: md,
        commitMessage: `chore(diet): update ${ym} log from PWA`
      });
      state.dirtyMonths.delete(ym);
    }
    state.settings.lastSyncedAt = new Date().toISOString();
    saveSettings(state.settings);
    saveDirtyMonths();
    if (!silent) showToast('已成功同步 JSON 與 Markdown 至 GitHub');
  } catch (err) {
    if (!silent) showToast(`同步失敗：${err.message}`);
  } finally {
    state.isSyncing = false;
    updateSyncBadge();
    renderSettingsSyncInfo();
  }
}

async function seedInitialData() {
  const today = getLocalTodayString();
  const seedMonths = loadLocalMonths();
  state.months = seedMonths;
  state.quickItems = loadQuickItems();
  state.dirtyMonths = loadDirtyMonths();

  // Pick today if within 2026-12 or if user already has logs, else load seed file
  if (!state.months['2026-12']) {
    try {
      const res = await fetch('./data/diet_2026-12.json');
      if (res.ok) {
        const json = await res.json();
        state.months['2026-12'] = json;
        saveLocalMonths();
      }
    } catch {
      // Ignore fetch failure offline
    }
  }

  // Default selectedDate: today if >= 2026-12-05, else 2026-12-05
  if (today >= '2026-12-05') {
    state.selectedDate = today;
    state.calendarMonth = getYearMonth(today);
    state.calendarSelectedDate = today;
  } else {
    state.selectedDate = '2026-12-05';
    state.calendarMonth = '2026-12';
    state.calendarSelectedDate = '2026-12-05';
  }
}

// ---------- UI Helpers ----------

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, actionLabel = '', actionHandler = null) {
  const banner = document.getElementById('toast-banner');
  const msgEl = document.getElementById('toast-msg');
  const actBtn = document.getElementById('toast-action');
  msgEl.textContent = msg;
  if (actionLabel && actionHandler) {
    actBtn.textContent = actionLabel;
    actBtn.classList.remove('hidden');
    actBtn.onclick = () => {
      banner.classList.add('hidden');
      actionHandler();
    };
  } else {
    actBtn.classList.add('hidden');
    actBtn.onclick = null;
  }
  banner.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => banner.classList.add('hidden'), 3600);
}

function shiftDate(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function updateHeader() {
  const day = getDayRecord(state.selectedDate);
  const tierCfg = TIER_CONFIGS[day.tier || 'B'];
  document.getElementById('header-date-title').textContent = formatChineseDate(state.selectedDate);
  const badge = document.getElementById('header-tier-badge');
  badge.textContent = tierCfg.badge;
  updateSyncBadge();
}

function updateSyncBadge() {
  const btn = document.getElementById('sync-status-btn');
  const dot = document.getElementById('sync-dot');
  const lbl = document.getElementById('sync-label');
  const hasCloud = Boolean(state.settings.githubToken && state.settings.githubRepo);
  const pendingCount = state.dirtyMonths.size;

  btn.className = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-label text-label-sm border';
  if (state.isSyncing) {
    btn.classList.add('bg-secondary-container', 'text-on-secondary-container', 'border-secondary/30');
    dot.className = 'w-2 h-2 rounded-full bg-secondary animate-pulse';
    lbl.textContent = '同步中...';
  } else if (!state.isOnline || (pendingCount > 0 && hasCloud)) {
    btn.classList.add('bg-warning-container', 'text-on-warning-container', 'border-warning/40');
    dot.className = 'w-2 h-2 rounded-full bg-warning';
    lbl.textContent = pendingCount > 0 ? `待同步 (${pendingCount})` : '離線暫存';
  } else if (!hasCloud) {
    btn.classList.add('bg-surface-container-low', 'text-on-surface-variant', 'border-outline-variant');
    dot.className = 'w-2 h-2 rounded-full bg-outline';
    lbl.textContent = '本機模式';
  } else {
    btn.classList.add('bg-success-container', 'text-on-success-container', 'border-success/25');
    dot.className = 'w-2 h-2 rounded-full bg-success';
    lbl.textContent = '已同步';
  }
}

function updateNavTabs() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const tab = btn.dataset.nav;
    if (tab === 'snap') {
      const pill = btn.querySelector('span');
      pill.classList.toggle('ring-2', state.activeTab === 'snap');
      pill.classList.toggle('ring-primary/35', state.activeTab === 'snap');
      return;
    }
    const isActive = tab === state.activeTab;
    btn.classList.toggle('text-primary', isActive);
    btn.classList.toggle('text-on-surface-variant', !isActive);
    const icon = btn.querySelector('.material-symbols-outlined');
    if (icon) {
      icon.style.fontVariationSettings = isActive ? "'FILL' 1" : "'FILL' 0";
    }
  });
}

function setActiveTab(tab) {
  state.activeTab = tab;
  if (tab === 'rescue') {
    state.rescue.previewMeal = null;
  }
  updateNavTabs();
  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ---------- Computed Snap Nutrition ----------

function computeSnapMacros() {
  const s = state.snap;
  if (s.manualOverride) {
    return { ...s.manualOverride };
  }
  const b = s.baseMacros;
  const oil = OIL_MODIFIERS[s.oilKey] || OIL_MODIFIERS.normal;
  const sauce = SAUCE_MODIFIERS[s.sauceKey] || SAUCE_MODIFIERS.half;
  const mult = Number(s.portionMult) || 1;

  const p = Math.max(0, Math.round(b.p * mult));
  const c = Math.max(0, Math.round((b.c + sauce.cDelta) * mult));
  const fAfterOil = b.f * oil.fMult;
  const f = Math.max(0, Math.round((fAfterOil + sauce.fDelta) * mult));
  const fiber = Math.max(0, Math.round(b.fiber * mult));

  // Recompute kcal delta from base macros adjusted by oil/sauce + portion multiplier
  const baseKcalAtOne = b.kcal + (fAfterOil - b.f) * 9 + sauce.cDelta * 4 + sauce.fDelta * 9;
  const kcal = Math.max(0, Math.round(baseKcalAtOne * mult));

  return { kcal, p, c, f, fiber };
}

// ---------- View 1: Today Dashboard ----------

function renderTodayView() {
  const day = getDayRecord(state.selectedDate);
  const tierCfg = TIER_CONFIGS[day.tier || 'B'];
  const totals = sumDayMacros(day);
  const waterMl = Number(day.waterMl) || 0;
  const waterPct = Math.round((waterMl / tierCfg.water) * 100);
  const waterOver = waterMl - tierCfg.water;
  const isEmpty = day.meals.length === 0;

  const kcalPct = Math.min(100, Math.round((totals.kcal / tierCfg.kcal) * 100));
  const ringOffset = (314.16 * (1 - kcalPct / 100)).toFixed(1);
  const kcalRemain = tierCfg.kcal - totals.kcal;

  const fatStatus = totals.f > FIXED_TARGETS.fMax
    ? 'over'
    : totals.f >= FIXED_TARGETS.fWarn
      ? 'warn'
      : 'ok';

  const fatBarColor = fatStatus === 'over' ? 'bg-error' : fatStatus === 'warn' ? 'bg-warning' : 'bg-primary';
  const fatTextColor = fatStatus === 'over' ? 'text-error' : fatStatus === 'warn' ? 'text-on-warning-container' : 'text-on-surface';

  const heroSection = isEmpty
    ? `
      <section aria-label="今日戰況空白狀態" class="bg-surface-container border border-outline-variant rounded-lg p-gutter-lg shadow-sm flex flex-col items-center text-center gap-gutter-md">
        <div class="relative w-28 h-28 flex items-center justify-center">
          <svg class="w-28 h-28 -rotate-90" viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="50" fill="none" stroke="currentColor" stroke-width="10" class="text-surface-container-low"></circle>
          </svg>
          <div class="absolute inset-0 flex flex-col items-center justify-center">
            <span class="font-headline text-display-lg-mobile text-on-surface tabular-nums">0</span>
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">/ ${tierCfg.kcal.toLocaleString()} kcal</span>
          </div>
        </div>
        <p class="font-body text-body-md text-on-surface text-balance">
          今天還沒開吃！先確認上方 A / B / C 日型，準備出發補充燃料
        </p>
        <div class="w-full grid grid-cols-2 gap-gutter-sm">
          <button type="button" id="empty-snap-btn" class="inline-flex items-center justify-center gap-1 bg-primary text-on-primary py-gutter-sm px-gutter-sm rounded-full font-label text-label-lg shadow-sm hover:opacity-95">
            <span>📷 拍第一餐</span>
          </button>
          <button type="button" id="empty-quick-btn" class="inline-flex items-center justify-center gap-1 bg-surface-container-low border border-outline-variant text-on-surface py-gutter-sm px-gutter-sm rounded-full font-label text-label-lg hover:border-primary/40">
            <span>⚡ 下方快加補給</span>
          </button>
        </div>
      </section>
    `
    : `
      <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
        <div class="grid grid-cols-12 gap-gutter-md items-center">
          <div class="col-span-5 flex flex-col items-center justify-center">
            <div class="relative w-32 h-32 flex items-center justify-center">
              <svg class="w-32 h-32 -rotate-90" viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r="50" fill="none" stroke="currentColor" stroke-width="10" class="text-surface-container-low"></circle>
                <circle cx="60" cy="60" r="50" fill="none" stroke="currentColor" stroke-width="10" stroke-linecap="round" stroke-dasharray="314.16" stroke-dashoffset="${ringOffset}" class="${totals.kcal > tierCfg.kcal + 150 ? 'text-warning' : 'text-primary'} transition-all duration-300"></circle>
              </svg>
              <div class="absolute inset-0 flex flex-col items-center justify-center text-center px-1">
                <span class="font-headline text-display-lg-mobile text-on-surface tabular-nums">${totals.kcal.toLocaleString()}</span>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">/ ${tierCfg.kcal.toLocaleString()}</span>
              </div>
            </div>
            <span class="mt-1 inline-flex items-center ${kcalRemain >= 0 ? 'bg-primary-container text-on-primary-container' : 'bg-warning-container text-on-warning-container'} px-gutter-sm py-0.5 rounded-full font-label text-label-sm tabular-nums">
              ${kcalRemain >= 0 ? `剩餘 ${kcalRemain.toLocaleString()} kcal` : `超出 ${Math.abs(kcalRemain).toLocaleString()} kcal`}
            </span>
          </div>

          <div class="col-span-7 flex flex-col gap-gutter-sm">
            ${renderMacroBar('蛋白質', totals.p, tierCfg.p, 'g', totals.p >= tierCfg.p ? 'bg-primary' : 'bg-primary', totals.p >= tierCfg.p ? '達標!' : `缺 ${tierCfg.p - totals.p}g`, totals.p >= tierCfg.p ? 'bg-primary-container text-on-primary-container' : '')}
            ${renderMacroBar('碳水', totals.c, tierCfg.c, 'g', 'bg-secondary', '', '')}
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-1">
                  <span class="font-label text-label-sm ${fatTextColor}">脂肪</span>
                  ${fatStatus === 'over'
                    ? '<span class="inline-flex items-center bg-error-container text-on-error-container border border-error/35 px-1.5 rounded-full font-label text-[11px]">已超標</span>'
                    : fatStatus === 'warn'
                      ? '<span class="inline-flex items-center bg-warning-container text-on-warning-container border border-warning/35 px-1.5 rounded-full font-label text-[11px]">快滿囉</span>'
                      : ''}
                </div>
                <span class="font-mono text-mono-sm ${fatTextColor} tabular-nums">${totals.f} / ${tierCfg.f} g</span>
              </div>
              <div class="w-full h-2 bg-surface-container-low rounded-full overflow-hidden">
                <div class="h-full ${fatBarColor} rounded-full transition-all duration-300" style="width: ${Math.min(100, Math.round((totals.f / tierCfg.f) * 100))}%;"></div>
              </div>
            </div>
            ${renderMacroBar('膳食纖維', totals.fiber, tierCfg.fiber, 'g', 'bg-primary/70', '', '')}
          </div>
        </div>

        ${(totals.f >= FIXED_TARGETS.fWarn && totals.p < FIXED_TARGETS.p) ? `
          <button type="button" id="fat-alert-rescue-btn" role="alert" class="w-full text-left bg-warning-container border border-warning/45 rounded-DEFAULT p-gutter-md flex items-center justify-between gap-gutter-sm hover:opacity-95">
            <span class="font-label text-label-lg text-on-warning-container text-balance">
              ⚠️ 脂肪已達 ${totals.f}/${tierCfg.f}g（蛋白仍缺 ${FIXED_TARGETS.p - totals.p}g）！點此看零油自煮補救方案 →
            </span>
          </button>
        ` : ''}
      </section>
    `;

  const mealCardsHtml = day.meals.length === 0
    ? ''
    : day.meals.map((meal) => `
      <button type="button" data-edit-meal="${escapeHtml(meal.id)}" class="w-full text-left bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex items-center gap-gutter-md hover:border-primary/40 transition-colors">
        ${meal.thumbnail
          ? `<img src="${escapeHtml(meal.thumbnail)}" alt="${escapeHtml(meal.title)}" class="w-16 h-16 rounded-md object-cover shrink-0 border border-outline-variant" />`
          : `<div class="w-16 h-16 rounded-md bg-surface-container-low border border-outline-variant shrink-0 flex items-center justify-center text-primary">
               <span class="material-symbols-outlined text-[26px]">${meal.source === '自煮' ? 'skillet' : 'restaurant'}</span>
             </div>`
        }
        <div class="min-w-0 flex-1 flex flex-col gap-1">
          <div class="flex items-center justify-between gap-1">
            <p class="font-label text-label-sm text-on-surface-variant">${escapeHtml(meal.mealType)} · ${escapeHtml(meal.source)}</p>
            <span class="material-symbols-outlined text-[16px] text-on-surface-variant/60">edit</span>
          </div>
          <h3 class="font-title text-title-md text-on-surface line-clamp-2">${escapeHtml(meal.title)}</h3>
          <p class="font-mono text-mono-sm text-primary tabular-nums">${meal.kcal.toLocaleString()} kcal · P${meal.p} · C${meal.c} · F${meal.f} · 纖${meal.fiber}</p>
        </div>
      </button>
    `).join('');

  return `
    <!-- A / B / C Training Day Switcher -->
    <section aria-label="訓練強度切換" class="flex flex-col gap-1.5">
      <div role="tablist" aria-label="訓練日切換" class="grid grid-cols-3 gap-gutter-xs bg-surface-container-low p-gutter-xs rounded-full border border-outline-variant">
        ${['A', 'B', 'C'].map((k) => {
          const cfg = TIER_CONFIGS[k];
          const active = (day.tier || 'B') === k;
          return `
            <button role="tab" type="button" data-tier-switch="${k}" aria-selected="${active}" class="py-1.5 px-gutter-sm rounded-full font-label text-label-lg transition-colors ${active ? 'bg-primary text-on-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}">
              ${cfg.label}
            </button>
          `;
        }).join('')}
      </div>
      <p class="font-label text-label-sm text-on-surface-variant px-1">${escapeHtml(tierCfg.desc)}</p>
    </section>

    ${heroSection}

    <!-- Hydration Widget (Uncapped, No Electrolyte Button) -->
    <section aria-label="每日補水" class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-gutter-xs">
          <span class="material-symbols-outlined text-secondary text-[18px]" aria-hidden="true">water_drop</span>
          <span class="font-label text-label-lg text-on-surface">每日補水</span>
          <span class="font-mono text-mono-md text-on-secondary-container tabular-nums">${waterMl.toLocaleString()} / ${tierCfg.water.toLocaleString()} ml</span>
        </div>
        <span class="font-mono text-mono-sm ${waterOver > 0 ? 'text-primary font-bold' : 'text-on-surface-variant'} tabular-nums">
          ${waterOver > 0 ? `${waterPct}% · 超標 +${waterOver.toLocaleString()} ml` : `${waterPct}%`}
        </span>
      </div>
      <div class="w-full h-2 bg-surface-container-low rounded-full overflow-hidden">
        <div class="h-full ${waterOver >= 0 ? 'bg-primary' : 'bg-secondary'} rounded-full transition-all duration-300" style="width: ${Math.min(100, waterPct)}%;"></div>
      </div>
      <div class="grid grid-cols-5 gap-gutter-sm">
        <button type="button" data-water-delta="250" class="col-span-2 bg-surface-container-low border border-outline-variant text-on-surface py-1.5 px-gutter-sm rounded-full font-mono text-mono-md tabular-nums hover:border-secondary/50 active:scale-95 transition-transform">
          +250ml
        </button>
        <button type="button" data-water-delta="500" class="col-span-2 bg-secondary-container text-on-secondary-container border border-secondary/30 py-1.5 px-gutter-sm rounded-full font-mono text-mono-md tabular-nums hover:opacity-90 active:scale-95 transition-transform">
          +500ml
        </button>
        <button type="button" data-water-delta="-250" aria-label="減少 250ml" class="col-span-1 bg-surface-container border border-outline-variant text-on-surface-variant py-1.5 px-1 rounded-full font-mono text-mono-sm tabular-nums hover:text-error active:scale-95 transition-transform">
          -250
        </button>
      </div>
    </section>

    <!-- 1-Tap Quick-Add Protein Bar -->
    <section id="quick-add-section" aria-label="一鍵快速補記">
      <div class="flex items-center justify-between mb-gutter-xs">
        <h2 class="font-label text-label-lg text-on-surface-variant">一鍵快速加餐</h2>
        <span class="font-label text-label-sm text-primary">輕點即記</span>
      </div>
      <div class="flex items-center gap-gutter-sm overflow-x-auto no-scrollbar pb-1">
        ${state.quickItems.map((item) => `
          <button type="button" data-quick-add="${escapeHtml(item.id)}" class="inline-flex items-center gap-1.5 bg-surface-container border border-outline-variant text-on-surface px-gutter-md py-1.5 rounded-full font-label text-label-lg shadow-sm whitespace-nowrap shrink-0 hover:border-primary/50 active:scale-95 transition-transform">
            <span class="material-symbols-outlined text-primary text-[16px]" aria-hidden="true">${escapeHtml(item.icon || 'add')}</span>
            <span>${escapeHtml(item.shortName || item.name)}</span>
          </button>
        `).join('')}
      </div>
    </section>

    <!-- Today's Meal Photo Feed -->
    <section aria-label="今日餐桌日誌" class="flex flex-col gap-gutter-sm">
      <div class="flex items-center justify-between">
        <h2 class="font-label text-label-lg text-on-surface-variant">今日餐桌日誌</h2>
        <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">${day.meals.length} 筆紀錄</span>
      </div>
      ${mealCardsHtml || '<p class="font-body text-body-md text-on-surface-variant bg-surface-container-low border border-outline-variant rounded-lg p-gutter-md text-center">尚無餐點紀錄，點下方「+ 拍照快記」或上方快捷鍵開始。</p>'}
    </section>
  `;
}

function renderMacroBar(label, current, target, unit, barColor, badgeText, badgeClass) {
  const pct = Math.min(100, Math.round((current / target) * 100));
  return `
    <div class="flex flex-col gap-1">
      <div class="flex items-center justify-between gap-1">
        <div class="flex items-center gap-1">
          <span class="font-label text-label-sm text-on-surface">${label}</span>
          ${badgeText ? `<span class="inline-flex items-center ${badgeClass || 'bg-surface-container-low text-on-surface-variant'} px-1.5 rounded-full font-label text-[11px]">${badgeText}</span>` : ''}
        </div>
        <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">${current} / ${target} ${unit}</span>
      </div>
      <div class="w-full h-2 bg-surface-container-low rounded-full overflow-hidden">
        <div class="h-full ${barColor} rounded-full transition-all duration-300" style="width: ${pct}%;"></div>
      </div>
    </div>
  `;
}

// ---------- View 2: AI Snap & Log ----------

function renderSnapView() {
  const s = state.snap;
  const computed = computeSnapMacros();
  const oil = OIL_MODIFIERS[s.oilKey] || OIL_MODIFIERS.normal;
  const sauce = SAUCE_MODIFIERS[s.sauceKey] || SAUCE_MODIFIERS.half;

  const photoZone = s.thumbnail
    ? `
      <section aria-label="餐點照片預覽" class="relative rounded-lg overflow-hidden border border-outline-variant bg-surface-container shadow-sm">
        <img src="${escapeHtml(s.thumbnail)}" alt="餐點預覽" class="w-full h-48 object-cover" />
        ${s.status === 'scanning' ? `
          <div class="absolute inset-0 bg-on-surface/30 flex items-center justify-center">
            <span class="inline-flex items-center gap-2 bg-surface-container/95 border border-primary/30 px-gutter-md py-1.5 rounded-full shadow-sm">
              <span class="w-2.5 h-2.5 rounded-full bg-primary animate-pulse" aria-hidden="true"></span>
              <span class="font-label text-label-lg text-primary">AI 正在估算份量與烹調用油...</span>
            </span>
          </div>
        ` : s.status === 'ready' ? `
          <div class="absolute top-3 left-3 inline-flex items-center gap-1.5 bg-surface-container/95 border border-primary/25 px-gutter-sm py-1 rounded-full shadow-sm">
            <span class="w-2 h-2 rounded-full bg-primary" aria-hidden="true"></span>
            <span class="font-label text-label-sm text-primary">AI 料理辨識完成</span>
          </div>
        ` : ''}
        <div class="absolute bottom-3 right-3 flex items-center gap-1.5">
          <label class="cursor-pointer inline-flex items-center gap-1 bg-surface-container/95 border border-outline-variant text-on-surface px-gutter-sm py-1 rounded-full font-label text-label-sm shadow-sm hover:border-primary/40">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">photo_camera</span>
            <span>重拍 / 換圖</span>
            <input id="snap-album-input" type="file" accept="image/*" class="hidden" />
          </label>
        </div>
      </section>
    `
    : `
      <section aria-label="拍攝或上傳食物照片" class="bg-surface-container border-2 border-dashed border-outline-variant rounded-lg p-gutter-lg shadow-sm flex flex-col items-center text-center gap-gutter-md">
        <div class="w-14 h-14 rounded-full bg-primary-container text-primary flex items-center justify-center">
          <span class="material-symbols-outlined text-[28px]" aria-hidden="true">add_a_photo</span>
        </div>
        <div class="flex flex-col gap-1">
          <h2 class="font-title text-title-md text-on-surface">拍照或選取相簿，AI 自動算營養</h2>
          <p class="font-body text-body-md text-on-surface-variant text-xs">支援先壓縮成輕量縮圖再送 Gemini 估算，免等開電腦</p>
        </div>
        <div class="w-full grid grid-cols-2 gap-gutter-sm">
          <label class="cursor-pointer inline-flex items-center justify-center gap-1.5 bg-primary text-on-primary py-gutter-sm px-gutter-sm rounded-full font-label text-label-lg shadow-sm hover:opacity-95">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">photo_camera</span>
            <span>立即拍照</span>
            <input id="snap-camera-input" type="file" accept="image/*" capture="environment" class="hidden" />
          </label>
          <label class="cursor-pointer inline-flex items-center justify-center gap-1.5 bg-surface-container-low border border-outline-variant text-on-surface py-gutter-sm px-gutter-sm rounded-full font-label text-label-lg hover:border-primary/40">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">photo_library</span>
            <span>選取相簿</span>
            <input id="snap-album-input" type="file" accept="image/*" class="hidden" />
          </label>
        </div>
      </section>
    `;

  const scanningSkeleton = s.status === 'scanning'
    ? `
      <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm" aria-busy="true">
        <div class="flex items-center justify-between gap-gutter-md">
          <div class="h-4 w-32 bg-surface-container-high rounded-full animate-pulse"></div>
          <div class="h-4 w-16 bg-surface-container-high rounded-full animate-pulse"></div>
        </div>
        <div class="h-2.5 w-full bg-surface-container-high rounded-full animate-pulse"></div>
        <div class="h-2.5 w-4/5 bg-surface-container-high rounded-full animate-pulse"></div>
        <div class="grid grid-cols-4 gap-gutter-xs pt-1">
          <div class="h-12 bg-surface-container-low border border-outline-variant rounded-DEFAULT animate-pulse"></div>
          <div class="h-12 bg-surface-container-low border border-outline-variant rounded-DEFAULT animate-pulse"></div>
          <div class="h-12 bg-surface-container-low border border-outline-variant rounded-DEFAULT animate-pulse"></div>
          <div class="h-12 bg-surface-container-low border border-outline-variant rounded-DEFAULT animate-pulse"></div>
        </div>
      </section>
    `
    : '';

  const estimationCard = s.hasDraft && s.status !== 'scanning'
    ? `
      <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-md">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-title text-title-md text-on-surface">AI 營養估算</h2>
          <div class="flex items-center gap-1">
            <input id="snap-kcal-input" type="number" value="${computed.kcal}" class="w-20 text-right bg-surface-container-low border border-outline-variant rounded-DEFAULT px-2 py-0.5 font-mono text-mono-md text-primary tabular-nums" />
            <span class="font-mono text-mono-sm text-on-surface-variant">kcal</span>
          </div>
        </div>

        <!-- Meal Title & Meal Type -->
        <div class="flex flex-col gap-gutter-xs">
          <input id="snap-title-input" type="text" value="${escapeHtml(s.title)}" placeholder="餐點品名" class="w-full bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-gutter-sm font-title text-title-md text-on-surface focus:border-primary focus:ring-0" />
          <div class="flex flex-wrap gap-1.5 pt-1">
            ${MEAL_TYPES.map((mt) => `
              <button type="button" data-snap-mealtype="${mt}" class="px-2.5 py-1 rounded-full font-label text-label-sm border ${s.mealType === mt ? 'bg-primary text-on-primary border-primary' : 'bg-surface-container-low text-on-surface-variant border-outline-variant'}">
                ${mt}
              </button>
            `).join('')}
          </div>
        </div>

        <!-- Integrated Dining Context Controls (Directly recalculate macros below) -->
        <div class="bg-surface-container-low border border-outline-variant rounded-DEFAULT p-gutter-sm flex flex-col gap-gutter-sm">
          <div class="flex items-center justify-between">
            <span class="font-label text-label-sm text-on-surface-variant">用餐情境微調（即時重算熱量與油脂）</span>
            ${s.manualOverride ? `<button type="button" id="reset-override-btn" class="font-label text-[11px] text-primary underline">恢復自動計算</button>` : ''}
          </div>

          <!-- Cooking Oil -->
          <div class="flex flex-col gap-1">
            <span class="font-label text-[11px] text-on-surface-variant">烹調用油</span>
            <div class="grid grid-cols-3 gap-1">
              ${Object.values(OIL_MODIFIERS).map((opt) => `
                <button type="button" data-snap-oil="${opt.key}" class="py-1 px-1.5 rounded-full font-label text-label-sm border ${s.oilKey === opt.key ? 'bg-primary-container border-primary/40 text-on-primary-container' : 'bg-surface-container border-outline-variant text-on-surface-variant'}">
                  ${opt.label}
                </button>
              `).join('')}
            </div>
          </div>

          <!-- Sauce -->
          <div class="flex flex-col gap-1">
            <span class="font-label text-[11px] text-on-surface-variant">醬汁／滷汁</span>
            <div class="grid grid-cols-3 gap-1">
              ${Object.values(SAUCE_MODIFIERS).map((opt) => `
                <button type="button" data-snap-sauce="${opt.key}" class="py-1 px-1.5 rounded-full font-label text-label-sm border ${s.sauceKey === opt.key ? 'bg-primary-container border-primary/40 text-on-primary-container' : 'bg-surface-container border-outline-variant text-on-surface-variant'}">
                  ${opt.label}
                </button>
              `).join('')}
            </div>
          </div>

          <!-- Portion Multiplier Slider (Merged with solo/share context) -->
          <label class="flex flex-col gap-1 pt-0.5">
            <div class="flex items-center justify-between">
              <span class="font-label text-[11px] text-on-surface-variant">實際食用份量倍率</span>
              <span id="snap-mult-label" class="font-mono text-mono-sm text-primary tabular-nums">${s.portionMult.toFixed(1)}x ${s.portionMult <= 0.6 ? '(約一半/分食)' : s.portionMult >= 1.3 ? '(加大份量)' : '(一人獨享)'}</span>
            </div>
            <input id="snap-portion-slider" type="range" min="0.5" max="1.5" step="0.1" value="${s.portionMult}" class="w-full accent-primary bg-surface-container h-2 rounded-full cursor-pointer" />
            <div class="flex justify-between font-mono text-[11px] text-on-surface-variant tabular-nums">
              <span>0.5x 分食</span>
              <span>1.0x 獨享</span>
              <span>1.5x 加大</span>
            </div>
          </label>
        </div>

        <!-- Editable 4 Macro Tiles -->
        <div class="grid grid-cols-4 gap-gutter-xs">
          <label class="bg-primary-container/60 border border-primary/25 rounded-DEFAULT p-gutter-xs text-center flex flex-col gap-0.5">
            <span class="font-label text-label-sm text-on-primary-container">蛋白質(g)</span>
            <input data-macro-field="p" type="number" value="${computed.p}" class="w-full text-center bg-transparent border-0 p-0 font-mono text-mono-md text-primary tabular-nums focus:ring-0" />
          </label>
          <label class="bg-secondary-container/70 border border-secondary/25 rounded-DEFAULT p-gutter-xs text-center flex flex-col gap-0.5">
            <span class="font-label text-label-sm text-on-secondary-container">碳水(g)</span>
            <input data-macro-field="c" type="number" value="${computed.c}" class="w-full text-center bg-transparent border-0 p-0 font-mono text-mono-md text-on-secondary-container tabular-nums focus:ring-0" />
          </label>
          <label class="bg-warning-container border border-warning/35 rounded-DEFAULT p-gutter-xs text-center flex flex-col gap-0.5">
            <span class="font-label text-label-sm text-on-warning-container">脂肪(g)</span>
            <input data-macro-field="f" type="number" value="${computed.f}" class="w-full text-center bg-transparent border-0 p-0 font-mono text-mono-md text-on-warning-container tabular-nums focus:ring-0" />
          </label>
          <label class="bg-surface-container-low border border-outline-variant rounded-DEFAULT p-gutter-xs text-center flex flex-col gap-0.5">
            <span class="font-label text-label-sm text-on-surface-variant">纖維(g)</span>
            <input data-macro-field="fiber" type="number" value="${computed.fiber}" class="w-full text-center bg-transparent border-0 p-0 font-mono text-mono-md text-on-surface tabular-nums focus:ring-0" />
          </label>
        </div>
      </section>

      <button id="save-snap-meal-btn" type="button" class="w-full inline-flex items-center justify-center gap-gutter-sm bg-primary text-on-primary py-gutter-md px-gutter-lg rounded-full font-label text-label-lg shadow-sm hover:opacity-95 active:scale-95 transition-transform">
        <span>確認寫入今日紀錄</span>
      </button>
    `
    : '';

  return `
    ${photoZone}

    <!-- Quick Text / Photo Hint Input (No separate flavor/portion memo field) -->
    <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center gap-2">
        <input id="snap-hint-input" type="text" value="${escapeHtml(s.textHint)}" placeholder="沒拍照也可直接打字（例：雞腿便當飯吃一半）" class="flex-1 bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-gutter-sm text-body-md text-on-surface focus:border-primary focus:ring-0" />
      </div>
      <div class="grid grid-cols-2 gap-gutter-sm">
        <button id="run-ai-analyze-btn" type="button" ${s.status === 'scanning' ? 'disabled' : ''} class="bg-primary text-on-primary py-2 px-gutter-sm rounded-full font-label text-label-lg shadow-sm hover:opacity-95 disabled:opacity-50">
          ✨ AI 估算營養
        </button>
        <button id="manual-draft-btn" type="button" class="bg-surface-container-low border border-outline-variant text-on-surface py-2 px-gutter-sm rounded-full font-label text-label-lg hover:border-primary/40">
          ✏️ 手動填寫數值
        </button>
      </div>
      ${s.status === 'error' ? `
        <div role="alert" class="bg-error-container border border-error/30 text-on-error-container rounded-DEFAULT p-gutter-sm text-xs font-label">
          ${escapeHtml(s.errorMsg)}
        </div>
      ` : ''}
    </section>

    ${scanningSkeleton}
    ${estimationCard}
  `;
}

// ---------- View 3: Rescue & Macro Simulator (NO useless bottom sliders) ----------

function renderRescueView() {
  const day = getDayRecord(state.selectedDate);
  const tierCfg = TIER_CONFIGS[day.tier || 'B'];
  const totals = sumDayMacros(day);

  const rem = {
    kcal: Math.max(0, tierCfg.kcal - totals.kcal),
    p: Math.max(0, FIXED_TARGETS.p - totals.p),
    c: Math.max(0, tierCfg.c - totals.c),
    f: Math.max(0, tierCfg.f - totals.f),
    fiber: Math.max(0, FIXED_TARGETS.fiber - totals.fiber)
  };

  const recipes = state.rescue.aiCards && state.rescue.aiCards.length
    ? state.rescue.aiCards
    : buildDynamicRescueList(rem, state.rescue.sourceType, state.rescue.batchIndex);

  const preview = state.rescue.previewMeal;
  const addKcal = preview ? preview.kcal : 0;
  const addP = preview ? preview.p : 0;
  const addC = preview ? preview.c : 0;
  const addF = preview ? preview.f : 0;
  const addFib = preview ? preview.fiber : 0;

  const totalFatAfter = totals.f + addF;
  const fatOverAfter = totalFatAfter > FIXED_TARGETS.fMax;

  const advisoryText = rem.f <= 10
    ? `今日脂肪只剩 ${rem.f}g！以下推薦優先避開高油脂，幫你補齊 ${rem.p}g 蛋白與 ${rem.c}g 碳水`
    : `今日還缺蛋白質 ${rem.p}g、碳水 ${rem.c}g、纖維 ${rem.fiber}g（脂肪尚餘 ${rem.f}g），已依此刻缺口自動配好份量`;

  return `
    <!-- Top Tactical Advisory Banner -->
    <section role="alert" class="${rem.f <= 10 ? 'bg-warning-container border-warning/35 text-on-warning-container' : 'bg-primary-container border-primary/25 text-on-primary-container'} border rounded-lg p-gutter-md">
      <p class="font-label text-label-lg text-balance">${escapeHtml(advisoryText)}</p>
    </section>

    <!-- Live Ghost-Preview Bar Card -->
    <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center justify-between">
        <span class="font-label text-label-lg text-on-surface">
          ${preview ? `預覽疊加：${escapeHtml(preview.title.slice(0, 14))}…` : '點下方卡片「試算看看」預覽疊加效果'}
        </span>
        <span class="font-mono text-mono-md text-primary tabular-nums">
          ${totals.kcal.toLocaleString()}${addKcal ? ` + ${addKcal}` : ''} kcal
        </span>
      </div>

      ${renderGhostBar('蛋白質', totals.p, addP, FIXED_TARGETS.p, 'bg-primary', 'striped-sage', 'text-primary')}
      ${renderGhostBar('碳水', totals.c, addC, tierCfg.c, 'bg-secondary', 'striped-sage', 'text-on-secondary-container')}
      ${renderGhostBar(`脂肪 (上限 ${FIXED_TARGETS.fMax}g)`, totals.f, addF, tierCfg.f, totals.f >= FIXED_TARGETS.fWarn ? 'bg-warning' : 'bg-primary', fatOverAfter ? 'striped-warn' : 'striped-sage', fatOverAfter ? 'text-error font-bold' : 'text-on-warning-container')}
      ${renderGhostBar('膳食纖維', totals.fiber, addFib, FIXED_TARGETS.fiber, 'bg-primary/70', 'striped-sage', 'text-on-surface-variant')}
    </section>

    <!-- Source Toggle + Refresh Batch + AI Custom Trigger -->
    <section class="flex flex-col gap-gutter-sm">
      <div role="tablist" class="grid grid-cols-2 gap-gutter-xs bg-surface-container-low p-gutter-xs rounded-full border border-outline-variant">
        <button role="tab" type="button" data-rescue-source="home" aria-selected="${state.rescue.sourceType === 'home'}" class="py-1.5 px-gutter-sm rounded-full font-label text-label-sm ${state.rescue.sourceType === 'home' ? 'bg-primary text-on-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}">
          🏠 氣炸鍋・微波爐自煮
        </button>
        <button role="tab" type="button" data-rescue-source="out" aria-selected="${state.rescue.sourceType === 'out'}" class="py-1.5 px-gutter-sm rounded-full font-label text-label-sm ${state.rescue.sourceType === 'out' ? 'bg-primary text-on-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}">
          🏪 超商・外食組合
        </button>
      </div>

      <div class="grid grid-cols-2 gap-gutter-sm">
        <button id="rescue-shuffle-btn" type="button" class="bg-surface-container border border-outline-variant text-on-surface py-1.5 px-gutter-sm rounded-full font-label text-label-sm hover:border-primary/40">
          🔄 換一批組合
        </button>
        <button id="rescue-ai-toggle-btn" type="button" class="bg-primary-container border border-primary/30 text-on-primary-container py-1.5 px-gutter-sm rounded-full font-label text-label-sm hover:opacity-90">
          ✨ AI 清冰箱／客製推薦
        </button>
      </div>

      ${state.rescue.showAiHintBox ? `
        <div class="bg-surface-container border border-outline-variant rounded-lg p-gutter-sm flex flex-col gap-gutter-xs">
          <input id="rescue-ai-hint-input" type="text" value="${escapeHtml(state.rescue.aiHint)}" placeholder="選填（例：冰箱有鯛魚和板豆腐 / 我在買滷味）" class="w-full bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-1.5 text-sm focus:border-primary focus:ring-0" />
          <button id="rescue-ai-go-btn" type="button" ${state.rescue.isLoadingAI ? 'disabled' : ''} class="w-full bg-primary text-on-primary py-1.5 rounded-full font-label text-label-sm disabled:opacity-50">
            ${state.rescue.isLoadingAI ? 'AI 正在依剩餘扣打配餐中...' : '請 Gemini 現場配出 2 套菜單'}
          </button>
        </div>
      ` : ''}
    </section>

    <!-- Dynamic Rescue Recipe Cards -->
    <section aria-label="動態補救菜單推薦" class="flex flex-col gap-gutter-sm">
      ${recipes.map((r, idx) => `
        <article class="bg-surface-container border ${state.rescue.previewMeal?.id === r.id ? 'border-primary ring-1 ring-primary/30' : 'border-outline-variant'} rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
          <div class="flex flex-col gap-1">
            <div class="flex items-center justify-between gap-2">
              <span class="inline-flex self-start ${r.isAI ? 'bg-secondary-container text-on-secondary-container' : 'bg-primary-container text-on-primary-container'} px-gutter-sm py-0.5 rounded-full font-label text-label-sm">${escapeHtml(r.badge)}</span>
              <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">${r.kcal} kcal</span>
            </div>
            <h2 class="font-title text-title-md text-on-surface text-pretty">${escapeHtml(r.title)}</h2>
            <p class="font-mono text-mono-sm text-primary tabular-nums">+P${r.p}g · +C${r.c}g · +F${r.f}g · +纖${r.fiber}g</p>
            ${r.prepNote ? `<p class="font-body text-xs text-on-surface-variant leading-relaxed">${escapeHtml(r.prepNote)}</p>` : ''}
          </div>
          <footer class="grid grid-cols-2 gap-gutter-sm">
            <button type="button" data-preview-idx="${idx}" class="bg-surface-container-low border border-outline-variant text-on-surface py-1.5 px-gutter-sm rounded-full font-label text-label-lg hover:border-primary/40">
              試算看看
            </button>
            <button type="button" data-adopt-idx="${idx}" class="bg-primary text-on-primary py-1.5 px-gutter-sm rounded-full font-label text-label-lg shadow-sm hover:opacity-95">
              採用這餐
            </button>
          </footer>
        </article>
      `).join('')}
    </section>
  `;
}

function renderGhostBar(label, baseVal, addVal, targetVal, solidColor, ghostClass, textClass) {
  const basePct = Math.min(100, Math.round((baseVal / targetVal) * 100));
  const addPct = Math.min(100 - basePct, Math.round((addVal / targetVal) * 100));
  const sumVal = baseVal + addVal;
  return `
    <div class="flex flex-col gap-1">
      <div class="flex items-center justify-between">
        <span class="font-label text-label-sm ${textClass}">${label}</span>
        <span class="font-mono text-mono-sm ${textClass} tabular-nums">
          ${addVal > 0 ? `${baseVal} + ${addVal} = ${sumVal} / ${targetVal} g` : `${baseVal} / ${targetVal} g`}
        </span>
      </div>
      <div class="w-full h-2.5 bg-surface-container-low rounded-full overflow-hidden flex items-center">
        <div class="h-full ${solidColor} transition-all duration-200" style="width: ${basePct}%;"></div>
        ${addPct > 0 ? `<div class="h-full ${ghostClass} border border-primary/40 rounded-r-full transition-all duration-200" style="width: ${addPct}%;"></div>` : ''}
      </div>
    </div>
  `;
}

// ---------- View 4: Calendar & Streaks (4 KPI cards: Protein, Fat, Water, Fiber) ----------

function renderCalendarView() {
  const ym = state.calendarMonth;
  const [year, month] = ym.split('-').map(Number);
  const monthData = ensureMonth(ym);
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDow = new Date(year, month - 1, 1).getDay();

  // Compute monthly stats across logged days
  const loggedDates = Object.keys(monthData.days)
    .filter((d) => {
      const rec = monthData.days[d];
      return (rec.meals && rec.meals.length > 0) || (rec.waterMl > 0);
    })
    .sort();

  let proteinStreak = 0;
  for (let i = loggedDates.length - 1; i >= 0; i--) {
    const t = sumDayMacros(monthData.days[loggedDates[i]]);
    if (t.p >= FIXED_TARGETS.p) proteinStreak++;
    else break;
  }

  const mealLoggedDays = loggedDates.filter((d) => (monthData.days[d].meals || []).length > 0);
  const fatOkDays = mealLoggedDays.filter((d) => sumDayMacros(monthData.days[d]).f <= FIXED_TARGETS.fMax).length;
  const fiberOkDays = mealLoggedDays.filter((d) => sumDayMacros(monthData.days[d]).fiber >= FIXED_TARGETS.fiber).length;
  const waterLoggedDays = loggedDates.filter((d) => (monthData.days[d].waterMl || 0) > 0);
  const waterOkDays = waterLoggedDays.filter((d) => {
    const rec = monthData.days[d];
    const cfg = TIER_CONFIGS[rec.tier || 'B'];
    return (rec.waterMl || 0) >= cfg.water;
  }).length;

  const fatRate = mealLoggedDays.length ? Math.round((fatOkDays / mealLoggedDays.length) * 100) : 0;
  const fiberRate = mealLoggedDays.length ? Math.round((fiberOkDays / mealLoggedDays.length) * 100) : 0;
  const waterRate = waterLoggedDays.length ? Math.round((waterOkDays / waterLoggedDays.length) * 100) : 0;

  // Build calendar cells
  const cells = [];
  for (let i = 0; i < firstDow; i++) {
    cells.push('<div class="h-11"></div>');
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${ym}-${String(d).padStart(2, '0')}`;
    const rec = monthData.days[dateStr];
    const hasMeals = rec && rec.meals && rec.meals.length > 0;
    const totals = hasMeals ? sumDayMacros(rec) : null;
    const tierKey = rec?.tier || getDefaultTierForDate(dateStr);
    const dotColor = tierKey === 'C' ? 'bg-primary' : tierKey === 'B' ? 'bg-secondary' : 'bg-on-surface-variant';

    let cellStyle = 'bg-surface-container-low border-outline-variant text-on-surface-variant';
    if (hasMeals) {
      if (totals.f > FIXED_TARGETS.fMax) {
        cellStyle = 'bg-error-container border-error/40 text-on-error-container';
      } else if (totals.p >= FIXED_TARGETS.p) {
        cellStyle = 'bg-primary-container border-primary/35 text-on-primary-container';
      } else {
        cellStyle = 'bg-warning-container border-warning/40 text-on-warning-container';
      }
    }
    const isSel = state.calendarSelectedDate === dateStr;
    cells.push(`
      <button type="button" data-cal-day="${dateStr}" class="h-11 rounded-DEFAULT border ${isSel ? 'border-2 border-primary ring-1 ring-primary/30' : ''} ${cellStyle} flex flex-col items-center justify-center gap-0.5">
        <span class="font-mono text-mono-sm tabular-nums">${d}</span>
        <span class="w-1.5 h-1.5 rounded-full ${dotColor}"></span>
      </button>
    `);
  }

  // Selected day detail
  const selDate = state.calendarSelectedDate;
  const selRec = monthData.days[selDate] || { tier: getDefaultTierForDate(selDate), waterMl: 0, meals: [] };
  const selTier = TIER_CONFIGS[selRec.tier || 'B'];
  const selTotals = sumDayMacros(selRec);
  const firstThumb = (selRec.meals || []).find((m) => m.thumbnail)?.thumbnail || '';

  return `
    <!-- 2x2 KPI Grid (Protein Streak, Fat Control, Water Hit Rate, Fiber Hit Rate) -->
    <section aria-label="本月達標統計" class="grid grid-cols-2 gap-gutter-sm items-stretch">
      <article class="bg-primary-container border border-primary/25 rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-primary-container">🔥 蛋白質達標連勝</span>
        <span class="font-headline text-headline-lg text-primary tabular-nums">${proteinStreak} 天</span>
      </article>
      <article class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-surface-variant">🛡️ 本月控油率 (≤65g)</span>
        <span class="font-headline text-headline-lg text-secondary tabular-nums">${fatRate}%</span>
      </article>
      <article class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-surface-variant">💧 飲水量達標率</span>
        <span class="font-headline text-headline-lg text-secondary tabular-nums">${waterRate}%</span>
      </article>
      <article class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-surface-variant">🥗 纖維達標率 (≥25g)</span>
        <span class="font-headline text-headline-lg text-primary tabular-nums">${fiberRate}%</span>
      </article>
    </section>

    <!-- Monthly Calendar Heatmap -->
    <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1">
          <button type="button" id="cal-prev-month" class="w-7 h-7 rounded-full bg-surface-container-low border border-outline-variant flex items-center justify-center text-on-surface-variant">
            <span class="material-symbols-outlined text-[16px]">chevron_left</span>
          </button>
          <h2 class="font-title text-title-md text-on-surface tabular-nums px-1">${year}年 ${month}月</h2>
          <button type="button" id="cal-next-month" class="w-7 h-7 rounded-full bg-surface-container-low border border-outline-variant flex items-center justify-center text-on-surface-variant">
            <span class="material-symbols-outlined text-[16px]">chevron_right</span>
          </button>
        </div>
        <div class="flex items-center gap-2 font-label text-[11px] text-on-surface-variant">
          <span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-primary"></span>達標</span>
          <span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-warning"></span>尚缺</span>
          <span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-error"></span>超油</span>
        </div>
      </div>

      <div class="grid grid-cols-7 gap-1.5 text-center font-label text-label-sm text-on-surface-variant">
        <span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span>
      </div>

      <div class="grid grid-cols-7 gap-1.5">${cells.join('')}</div>

      <div class="flex items-center justify-between pt-1 border-t border-outline-variant font-label text-label-sm text-on-surface-variant">
        <span>訓練日圓點</span>
        <div class="flex items-center gap-gutter-sm">
          <span class="inline-flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-on-surface-variant"></span>A 休息</span>
          <span class="inline-flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-secondary"></span>B 重訓</span>
          <span class="inline-flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-primary"></span>C 連戰</span>
        </div>
      </div>
    </section>

    <!-- Selected Day Review Card -->
    <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center gap-gutter-md">
        ${firstThumb
          ? `<img src="${escapeHtml(firstThumb)}" alt="當日餐點縮圖" class="w-14 h-14 rounded-md object-cover shrink-0 border border-outline-variant" />`
          : `<div class="w-14 h-14 rounded-md bg-surface-container-low border border-outline-variant shrink-0 flex items-center justify-center text-primary">
               <span class="material-symbols-outlined text-[24px]">calendar_today</span>
             </div>`
        }
        <div class="flex-1 min-w-0 flex flex-col gap-0.5">
          <div class="flex items-center justify-between gap-gutter-xs">
            <h3 class="font-title text-title-md text-on-surface tabular-nums">${formatChineseDate(selDate)}</h3>
            <span class="font-label text-label-sm text-primary">${selTier.badge}</span>
          </div>
          <p class="font-mono text-mono-md text-on-surface tabular-nums">${selTotals.kcal.toLocaleString()} / ${selTier.kcal.toLocaleString()} kcal</p>
          <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums">P${selTotals.p} · C${selTotals.c} · F${selTotals.f} · 纖${selTotals.fiber}g · 水${(selRec.waterMl || 0).toLocaleString()}ml</p>
        </div>
      </div>
      <button type="button" id="cal-jump-day-btn" class="w-full bg-surface-container-low border border-outline-variant text-primary py-1.5 rounded-full font-label text-label-sm hover:border-primary/40">
        切換至此日查看／補記 →
      </button>
    </section>
  `;
}

// ---------- Main View Render & Event Wiring ----------

function renderCurrentView() {
  updateHeader();
  const root = document.getElementById('view-root');
  if (state.activeTab === 'today') {
    root.innerHTML = renderTodayView();
    bindTodayEvents();
  } else if (state.activeTab === 'snap') {
    root.innerHTML = renderSnapView();
    bindSnapEvents();
  } else if (state.activeTab === 'rescue') {
    root.innerHTML = renderRescueView();
    bindRescueEvents();
  } else if (state.activeTab === 'calendar') {
    root.innerHTML = renderCalendarView();
    bindCalendarEvents();
  }
}

function bindTodayEvents() {
  document.querySelectorAll('[data-tier-switch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const day = getDayRecord(state.selectedDate);
      day.tier = btn.dataset.tierSwitch;
      markMonthDirty(getYearMonth(state.selectedDate));
      renderCurrentView();
    });
  });

  document.querySelectorAll('[data-water-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const day = getDayRecord(state.selectedDate);
      const delta = Number(btn.dataset.waterDelta);
      day.waterMl = Math.max(0, (Number(day.waterMl) || 0) + delta);
      markMonthDirty(getYearMonth(state.selectedDate));
      renderCurrentView();
    });
  });

  document.querySelectorAll('[data-quick-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.quickItems.find((q) => q.id === btn.dataset.quickAdd);
      if (!item) return;
      const day = getDayRecord(state.selectedDate);
      const mealId = `meal-${Date.now()}`;
      day.meals.push({
        id: mealId,
        mealType: item.mealType || getDefaultMealTypeByHour(),
        source: item.source || '自煮',
        title: item.name,
        kcal: item.kcal,
        p: item.p,
        c: item.c,
        f: item.f,
        fiber: item.fiber,
        note: '1秒快加',
        thumbnail: '',
        createdAt: new Date().toISOString()
      });
      markMonthDirty(getYearMonth(state.selectedDate));
      renderCurrentView();
      showToast(`已加入「${item.name}」`, '復原', () => {
        const d = getDayRecord(state.selectedDate);
        d.meals = d.meals.filter((m) => m.id !== mealId);
        markMonthDirty(getYearMonth(state.selectedDate));
        renderCurrentView();
      });
    });
  });

  document.getElementById('empty-snap-btn')?.addEventListener('click', () => setActiveTab('snap'));
  document.getElementById('empty-quick-btn')?.addEventListener('click', () => {
    document.getElementById('quick-add-section')?.scrollIntoView({ behavior: 'smooth' });
  });
  document.getElementById('fat-alert-rescue-btn')?.addEventListener('click', () => setActiveTab('rescue'));

  document.querySelectorAll('[data-edit-meal]').forEach((btn) => {
    btn.addEventListener('click', () => openMealEditModal(btn.dataset.editMeal));
  });
}

function bindSnapEvents() {
  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const [thumb, aiImg] = await Promise.all([
        compressImageForThumbnail(file),
        resizeImageForAI(file)
      ]);
      state.snap.thumbnail = thumb;
      state.snap.aiBase64 = aiImg.base64;
      state.snap.aiMimeType = aiImg.mimeType;
      state.snap.status = 'idle';
      renderCurrentView();
      // Auto-trigger AI analysis if API key is set
      if (state.settings.geminiApiKey) {
        runSnapAnalyze();
      }
    } catch {
      showToast('讀取圖片失敗，請重試');
    }
  };

  document.getElementById('snap-camera-input')?.addEventListener('change', handleFile);
  document.getElementById('snap-album-input')?.addEventListener('change', handleFile);

  document.getElementById('snap-hint-input')?.addEventListener('input', (e) => {
    state.snap.textHint = e.target.value;
  });

  document.getElementById('run-ai-analyze-btn')?.addEventListener('click', runSnapAnalyze);

  document.getElementById('manual-draft-btn')?.addEventListener('click', () => {
    state.snap.hasDraft = true;
    state.snap.status = 'idle';
    state.snap.title = state.snap.textHint.trim() || '自訂餐點';
    state.snap.baseMacros = { kcal: 500, p: 30, c: 55, f: 15, fiber: 4 };
    state.snap.manualOverride = null;
    renderCurrentView();
  });

  document.getElementById('snap-title-input')?.addEventListener('input', (e) => {
    state.snap.title = e.target.value;
  });

  document.querySelectorAll('[data-snap-mealtype]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.snap.mealType = btn.dataset.snapMealtype;
      renderCurrentView();
    });
  });

  document.querySelectorAll('[data-snap-oil]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.snap.oilKey = btn.dataset.snapOil;
      state.snap.source = btn.dataset.snapOil === 'low' ? '自煮' : '外食';
      state.snap.manualOverride = null;
      renderCurrentView();
    });
  });

  document.querySelectorAll('[data-snap-sauce]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.snap.sauceKey = btn.dataset.snapSauce;
      state.snap.manualOverride = null;
      renderCurrentView();
    });
  });

  document.getElementById('snap-portion-slider')?.addEventListener('input', (e) => {
    state.snap.portionMult = Number(e.target.value);
    state.snap.manualOverride = null;
    const computed = computeSnapMacros();
    document.getElementById('snap-mult-label').textContent = `${state.snap.portionMult.toFixed(1)}x ${state.snap.portionMult <= 0.6 ? '(約一半/分食)' : state.snap.portionMult >= 1.3 ? '(加大份量)' : '(一人獨享)'}`;
    document.getElementById('snap-kcal-input').value = computed.kcal;
    document.querySelectorAll('[data-macro-field]').forEach((inp) => {
      inp.value = computed[inp.dataset.macroField];
    });
  });

  document.getElementById('reset-override-btn')?.addEventListener('click', () => {
    state.snap.manualOverride = null;
    renderCurrentView();
  });

  const handleManualFieldEdit = () => {
    const kcal = Math.max(0, Math.round(Number(document.getElementById('snap-kcal-input').value) || 0));
    const current = computeSnapMacros();
    document.querySelectorAll('[data-macro-field]').forEach((inp) => {
      current[inp.dataset.macroField] = Math.max(0, Math.round(Number(inp.value) || 0));
    });
    current.kcal = kcal;
    state.snap.manualOverride = current;
  };

  document.getElementById('snap-kcal-input')?.addEventListener('change', handleManualFieldEdit);
  document.querySelectorAll('[data-macro-field]').forEach((inp) => {
    inp.addEventListener('change', handleManualFieldEdit);
  });

  document.getElementById('save-snap-meal-btn')?.addEventListener('click', () => {
    const finalMacros = computeSnapMacros();
    const day = getDayRecord(state.selectedDate);
    const oilLabel = OIL_MODIFIERS[state.snap.oilKey]?.label || '';
    const sauceLabel = SAUCE_MODIFIERS[state.snap.sauceKey]?.label || '';
    day.meals.push({
      id: `meal-${Date.now()}`,
      mealType: state.snap.mealType,
      source: state.snap.source,
      title: state.snap.title.trim() || '未命名餐點',
      kcal: finalMacros.kcal,
      p: finalMacros.p,
      c: finalMacros.c,
      f: finalMacros.f,
      fiber: finalMacros.fiber,
      note: state.snap.manualOverride
        ? '手動微調定案'
        : `${oilLabel}・${sauceLabel}・${state.snap.portionMult.toFixed(1)}x`,
      thumbnail: state.snap.thumbnail || '',
      createdAt: new Date().toISOString()
    });
    markMonthDirty(getYearMonth(state.selectedDate));
    // Reset snap draft
    state.snap = {
      ...state.snap,
      status: 'idle',
      errorMsg: '',
      thumbnail: '',
      aiBase64: null,
      textHint: '',
      hasDraft: false,
      title: '',
      oilKey: 'normal',
      sauceKey: 'half',
      portionMult: 1.0,
      manualOverride: null
    };
    showToast('已寫入今日紀錄！');
    setActiveTab('today');
  });
}

async function runSnapAnalyze() {
  if (!state.snap.aiBase64 && !state.snap.textHint.trim()) {
    showToast('請先拍照、選圖，或輸入餐點文字');
    return;
  }
  state.snap.status = 'scanning';
  state.snap.errorMsg = '';
  renderCurrentView();

  try {
    const res = await analyzeMealWithGemini({
      apiKey: state.settings.geminiApiKey,
      model: state.settings.geminiModel,
      imageBase64: state.snap.aiBase64,
      mimeType: state.snap.aiMimeType,
      textHint: state.snap.textHint.trim(),
      defaultMealType: getDefaultMealTypeByHour()
    });
    state.snap.status = 'ready';
    state.snap.hasDraft = true;
    state.snap.title = res.title;
    state.snap.mealType = res.mealType;
    state.snap.source = res.source;
    state.snap.oilKey = res.source === '自煮' ? 'low' : 'normal';
    state.snap.sauceKey = 'half';
    state.snap.portionMult = 1.0;
    state.snap.baseMacros = {
      kcal: res.kcal,
      p: res.p,
      c: res.c,
      f: res.f,
      fiber: res.fiber
    };
    state.snap.manualOverride = null;
  } catch (err) {
    state.snap.status = 'error';
    state.snap.errorMsg = err.message;
  }
  renderCurrentView();
}

function bindRescueEvents() {
  const day = getDayRecord(state.selectedDate);
  const tierCfg = TIER_CONFIGS[day.tier || 'B'];
  const totals = sumDayMacros(day);
  const rem = {
    kcal: Math.max(0, tierCfg.kcal - totals.kcal),
    p: Math.max(0, FIXED_TARGETS.p - totals.p),
    c: Math.max(0, tierCfg.c - totals.c),
    f: Math.max(0, tierCfg.f - totals.f),
    fiber: Math.max(0, FIXED_TARGETS.fiber - totals.fiber)
  };
  const currentList = state.rescue.aiCards && state.rescue.aiCards.length
    ? state.rescue.aiCards
    : buildDynamicRescueList(rem, state.rescue.sourceType, state.rescue.batchIndex);

  document.querySelectorAll('[data-rescue-source]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.rescue.sourceType = btn.dataset.rescueSource;
      state.rescue.aiCards = null;
      state.rescue.previewMeal = null;
      renderCurrentView();
    });
  });

  document.getElementById('rescue-shuffle-btn')?.addEventListener('click', () => {
    state.rescue.aiCards = null;
    state.rescue.batchIndex += 1;
    state.rescue.previewMeal = null;
    renderCurrentView();
  });

  document.getElementById('rescue-ai-toggle-btn')?.addEventListener('click', () => {
    state.rescue.showAiHintBox = !state.rescue.showAiHintBox;
    renderCurrentView();
  });

  document.getElementById('rescue-ai-hint-input')?.addEventListener('input', (e) => {
    state.rescue.aiHint = e.target.value;
  });

  document.getElementById('rescue-ai-go-btn')?.addEventListener('click', async () => {
    if (!state.settings.geminiApiKey) {
      showToast('請先點右上角設定 Gemini API Key');
      return;
    }
    state.rescue.isLoadingAI = true;
    renderCurrentView();
    try {
      const aiList = await generateRescueMealsWithGemini({
        apiKey: state.settings.geminiApiKey,
        model: state.settings.geminiModel,
        rem,
        sourceType: state.rescue.sourceType,
        userHint: state.rescue.aiHint.trim()
      });
      state.rescue.aiCards = aiList;
      state.rescue.previewMeal = aiList[0] || null;
      showToast('Gemini 已依今日缺口配好專屬菜單！');
    } catch (err) {
      showToast(`AI 配餐失敗：${err.message}`);
    } finally {
      state.rescue.isLoadingAI = false;
      renderCurrentView();
    }
  });

  document.querySelectorAll('[data-preview-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.previewIdx);
      state.rescue.previewMeal = currentList[idx] || null;
      renderCurrentView();
    });
  });

  document.querySelectorAll('[data-adopt-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.adoptIdx);
      const picked = currentList[idx];
      if (!picked) return;
      const d = getDayRecord(state.selectedDate);
      d.meals.push({
        id: `meal-${Date.now()}`,
        mealType: getDefaultMealTypeByHour(),
        source: picked.source,
        title: picked.title,
        kcal: picked.kcal,
        p: picked.p,
        c: picked.c,
        f: picked.f,
        fiber: picked.fiber,
        note: `採用補救方案：${picked.badge}`,
        thumbnail: '',
        createdAt: new Date().toISOString()
      });
      markMonthDirty(getYearMonth(state.selectedDate));
      showToast(`已採用「${picked.badge}」並更新今日圓環！`);
      setActiveTab('today');
    });
  });
}

function bindCalendarEvents() {
  document.getElementById('cal-prev-month')?.addEventListener('click', () => {
    const [y, m] = state.calendarMonth.split('-').map(Number);
    const dt = new Date(y, m - 2, 1);
    state.calendarMonth = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    state.calendarSelectedDate = `${state.calendarMonth}-01`;
    renderCurrentView();
  });

  document.getElementById('cal-next-month')?.addEventListener('click', () => {
    const [y, m] = state.calendarMonth.split('-').map(Number);
    const dt = new Date(y, m, 1);
    state.calendarMonth = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    state.calendarSelectedDate = `${state.calendarMonth}-01`;
    renderCurrentView();
  });

  document.querySelectorAll('[data-cal-day]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.calendarSelectedDate = btn.dataset.calDay;
      renderCurrentView();
    });
  });

  document.getElementById('cal-jump-day-btn')?.addEventListener('click', () => {
    state.selectedDate = state.calendarSelectedDate;
    setActiveTab('today');
  });
}

// ---------- Meal Edit Modal ----------

function openMealEditModal(mealId) {
  const day = getDayRecord(state.selectedDate);
  const meal = day.meals.find((m) => m.id === mealId);
  if (!meal) return;

  const modal = document.getElementById('meal-edit-modal');
  const body = document.getElementById('edit-meal-body');
  body.innerHTML = `
    <label class="flex flex-col gap-1">
      <span class="font-label text-label-sm text-on-surface-variant">餐點內容</span>
      <input id="em-title" type="text" value="${escapeHtml(meal.title)}" class="w-full bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-gutter-sm text-body-md" />
    </label>
    <div class="grid grid-cols-5 gap-1.5">
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-on-surface-variant">kcal</span><input id="em-kcal" type="number" value="${meal.kcal}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-1.5 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-primary">蛋白g</span><input id="em-p" type="number" value="${meal.p}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-1.5 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-secondary">碳水g</span><input id="em-c" type="number" value="${meal.c}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-1.5 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-warning">脂肪g</span><input id="em-f" type="number" value="${meal.f}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-1.5 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-on-surface-variant">纖維g</span><input id="em-fib" type="number" value="${meal.fiber}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-1.5 py-1 font-mono text-xs" /></label>
    </div>
    <div class="grid grid-cols-2 gap-gutter-sm pt-2">
      <button id="em-delete-btn" type="button" class="bg-error-container text-on-error-container border border-error/30 py-2 rounded-full font-label text-label-lg">
        刪除這筆紀錄
      </button>
      <button id="em-save-btn" type="button" class="bg-primary text-on-primary py-2 rounded-full font-label text-label-lg">
        儲存修改
      </button>
    </div>
  `;

  modal.classList.remove('hidden');
  modal.classList.add('flex');

  document.getElementById('em-save-btn').onclick = () => {
    meal.title = document.getElementById('em-title').value.trim() || meal.title;
    meal.kcal = Math.max(0, Math.round(Number(document.getElementById('em-kcal').value) || 0));
    meal.p = Math.max(0, Math.round(Number(document.getElementById('em-p').value) || 0));
    meal.c = Math.max(0, Math.round(Number(document.getElementById('em-c').value) || 0));
    meal.f = Math.max(0, Math.round(Number(document.getElementById('em-f').value) || 0));
    meal.fiber = Math.max(0, Math.round(Number(document.getElementById('em-fib').value) || 0));
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    markMonthDirty(getYearMonth(state.selectedDate));
    renderCurrentView();
    showToast('已更新餐點數值');
  };

  document.getElementById('em-delete-btn').onclick = () => {
    day.meals = day.meals.filter((m) => m.id !== mealId);
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    markMonthDirty(getYearMonth(state.selectedDate));
    renderCurrentView();
    showToast('已刪除該筆餐點');
  };
}

// ---------- Settings Modal ----------

function openSettingsModal() {
  document.getElementById('set-gemini-key').value = state.settings.geminiApiKey;
  document.getElementById('set-gemini-model').value = state.settings.geminiModel;
  document.getElementById('set-gh-token').value = state.settings.githubToken;
  document.getElementById('set-gh-repo').value = state.settings.githubRepo;
  document.getElementById('set-gh-branch').value = state.settings.githubBranch;
  renderSettingsSyncInfo();
  renderSettingsQuickList();
  const modal = document.getElementById('settings-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeSettingsModal() {
  const modal = document.getElementById('settings-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function renderSettingsSyncInfo() {
  const el = document.getElementById('settings-sync-time');
  if (!state.settings.githubToken || !state.settings.githubRepo) {
    el.textContent = '尚未設定 GitHub';
  } else if (state.settings.lastSyncedAt) {
    const dt = new Date(state.settings.lastSyncedAt);
    el.textContent = `上次同步：${dt.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;
  } else {
    el.textContent = '已設定・尚未同步';
  }
}

function renderSettingsQuickList() {
  const list = document.getElementById('settings-quick-list');
  list.innerHTML = state.quickItems.map((item) => `
    <li class="flex items-center justify-between bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-gutter-xs">
      <span class="font-body text-body-md text-on-surface">${escapeHtml(item.name)} · P${item.p}g / ${item.kcal}kcal</span>
      <button type="button" data-del-quick="${escapeHtml(item.id)}" aria-label="移除項目" class="text-on-surface-variant hover:text-error">
        <span class="material-symbols-outlined text-[18px]">delete</span>
      </button>
    </li>
  `).join('');

  list.querySelectorAll('[data-del-quick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.quickItems = state.quickItems.filter((q) => q.id !== btn.dataset.delQuick);
      saveQuickItems();
      renderSettingsQuickList();
      if (state.activeTab === 'today') renderCurrentView();
    });
  });
}

function showSettingsFeedback(msg, isError = false) {
  const el = document.getElementById('settings-sync-feedback');
  el.textContent = msg;
  el.className = `text-xs font-label rounded-DEFAULT px-2.5 py-1.5 ${isError ? 'bg-error-container text-on-error-container' : 'bg-primary-container text-on-primary-container'}`;
  el.classList.remove('hidden');
}

function bindGlobalEvents() {
  document.getElementById('prev-day-btn').addEventListener('click', () => {
    state.selectedDate = shiftDate(state.selectedDate, -1);
    renderCurrentView();
  });
  document.getElementById('next-day-btn').addEventListener('click', () => {
    state.selectedDate = shiftDate(state.selectedDate, 1);
    renderCurrentView();
  });

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.nav));
  });

  document.getElementById('open-settings-btn').addEventListener('click', openSettingsModal);
  document.getElementById('sync-status-btn').addEventListener('click', () => {
    if (state.dirtyMonths.size > 0 && state.settings.githubToken && state.settings.githubRepo && state.isOnline) {
      syncDirtyMonths(false);
    } else {
      openSettingsModal();
    }
  });
  document.getElementById('close-settings-btn').addEventListener('click', closeSettingsModal);
  document.getElementById('close-edit-meal-btn').addEventListener('click', () => {
    document.getElementById('meal-edit-modal').classList.add('hidden');
    document.getElementById('meal-edit-modal').classList.remove('flex');
  });

  document.querySelectorAll('.toggle-vis').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = document.getElementById(btn.dataset.toggleInput);
      if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });

  const collectSettingsFromInputs = () => {
    state.settings = {
      ...state.settings,
      geminiApiKey: document.getElementById('set-gemini-key').value.trim(),
      geminiModel: document.getElementById('set-gemini-model').value,
      githubToken: document.getElementById('set-gh-token').value.trim(),
      githubRepo: document.getElementById('set-gh-repo').value.trim(),
      githubBranch: document.getElementById('set-gh-branch').value.trim() || 'main'
    };
    saveSettings(state.settings);
    updateSyncBadge();
    renderSettingsSyncInfo();
  };

  document.getElementById('save-settings-btn').addEventListener('click', () => {
    collectSettingsFromInputs();
    showSettingsFeedback('金鑰與同步設定已儲存至本機');
  });

  document.getElementById('test-conn-btn').addEventListener('click', async () => {
    collectSettingsFromInputs();
    const msgs = [];
    try {
      if (state.settings.geminiApiKey) {
        await testGeminiConnection({ apiKey: state.settings.geminiApiKey, model: state.settings.geminiModel });
        msgs.push('Gemini 連線正常');
      }
      if (state.settings.githubToken && state.settings.githubRepo) {
        const gh = await testGitHubConnection(state.settings);
        msgs.push(`GitHub (${gh.fullName}) 正常`);
      }
      if (msgs.length === 0) {
        showSettingsFeedback('請至少填寫 Gemini Key 或 GitHub 資訊再測試', true);
      } else {
        showSettingsFeedback(`✅ ${msgs.join(' ｜ ')}`);
      }
    } catch (err) {
      showSettingsFeedback(`❌ 測試失敗：${err.message}`, true);
    }
  });

  document.getElementById('pull-cloud-btn').addEventListener('click', async () => {
    collectSettingsFromInputs();
    const ym = getYearMonth(state.selectedDate);
    try {
      const cloudMonth = await pullMonthFromGitHub({ ...state.settings, yearMonth: ym });
      if (!cloudMonth) {
        showSettingsFeedback(`雲端尚無 ${ym} 資料（可直接點下方「立即同步」建立）`);
        return;
      }
      state.months[ym] = cloudMonth;
      state.dirtyMonths.delete(ym);
      saveLocalMonths();
      saveDirtyMonths();
      renderCurrentView();
      showSettingsFeedback(`✅ 已從 GitHub 拉取 ${ym} 最新紀錄`);
    } catch (err) {
      showSettingsFeedback(`❌ 拉取失敗：${err.message}`, true);
    }
  });

  document.getElementById('manual-sync-btn').addEventListener('click', async () => {
    collectSettingsFromInputs();
    await syncDirtyMonths(false);
    const pending = state.dirtyMonths.size;
    if (pending === 0) {
      showSettingsFeedback('✅ 已成功推送 JSON 與 Markdown 至 GitHub');
    }
  });

  document.getElementById('download-md-btn').addEventListener('click', () => {
    const ym = getYearMonth(state.selectedDate);
    const md = generateMonthlyMarkdown(ym, ensureMonth(ym));
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `飲食紀錄_${ym}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast(`已下載 飲食紀錄_${ym}.md`);
  });

  document.getElementById('toggle-add-quick-btn').addEventListener('click', () => {
    document.getElementById('add-quick-form').classList.toggle('hidden');
  });

  document.getElementById('add-quick-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('nq-name').value.trim();
    if (!name) return;
    state.quickItems.push({
      id: `qa-${Date.now()}`,
      name,
      shortName: name.slice(0, 6),
      icon: 'bolt',
      mealType: getDefaultMealTypeByHour(),
      source: '自煮',
      kcal: Math.max(0, Math.round(Number(document.getElementById('nq-kcal').value) || 0)),
      p: Math.max(0, Math.round(Number(document.getElementById('nq-p').value) || 0)),
      c: Math.max(0, Math.round(Number(document.getElementById('nq-c').value) || 0)),
      f: Math.max(0, Math.round(Number(document.getElementById('nq-f').value) || 0)),
      fiber: Math.max(0, Math.round(Number(document.getElementById('nq-fib').value) || 0))
    });
    saveQuickItems();
    e.target.reset();
    e.target.classList.add('hidden');
    renderSettingsQuickList();
    if (state.activeTab === 'today') renderCurrentView();
  });

  window.addEventListener('online', () => {
    state.isOnline = true;
    updateSyncBadge();
    if (state.dirtyMonths.size > 0) {
      syncDirtyMonths(true);
    }
  });
  window.addEventListener('offline', () => {
    state.isOnline = false;
    updateSyncBadge();
  });
}

// ---------- Boot ----------

async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  await seedInitialData();
  bindGlobalEvents();
  updateNavTabs();
  renderCurrentView();
}

boot();
