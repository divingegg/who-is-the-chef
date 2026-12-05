import {
  DEFAULT_CUSTOM_TARGETS,
  buildTierConfigs,
  HYDRATION_FACTORS,
  DEFAULT_QUICK_ITEMS,
  OIL_MODIFIERS,
  SAUCE_MODIFIERS,
  MEAL_TYPES,
  getDefaultTierForDate,
  getDefaultMealTypeByHour,
  formatChineseDate,
  getLocalTodayString,
  inferMealWaterEq,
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
  loadDeviceSettings,
  saveDeviceSettings,
  observeAuth,
  signInWithGoogle,
  signOutUser,
  pullUserPreferences,
  pushUserPreferences,
  pullUserMonth,
  pushUserMonth
} from './firebase-sync.js';

const STORAGE_MONTHS_KEY = 'chef_months_v1';
const STORAGE_QUICK_KEY = 'chef_quick_items_v1';
const STORAGE_TARGETS_KEY = 'chef_custom_targets_v1';
const STORAGE_DIRTY_KEY = 'chef_dirty_months_v1';

const state = {
  activeTab: 'today',
  selectedDate: getLocalTodayString(),
  calendarMonth: getLocalTodayString().slice(0, 7),
  calendarSelectedDate: getLocalTodayString(),
  months: {},
  quickItems: [],
  customTargets: structuredClone(DEFAULT_CUSTOM_TARGETS),
  dirtyMonths: new Set(),
  deviceSettings: loadDeviceSettings(),
  user: null,
  isAuthReady: false,
  isOnline: navigator.onLine,
  isSyncing: false,
  toastTimer: null,
  snap: {
    status: 'idle',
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
    liquidMl: 0,
    hydrationFactor: 0,
    baseMacros: { kcal: 0, p: 0, c: 0, f: 0, fiber: 0 },
    manualOverride: null
  },
  rescue: {
    sourceType: 'home',
    batchIndex: 0,
    aiCards: null,
    isLoadingAI: false,
    aiHint: '',
    showAiHintBox: false,
    previewMeal: null
  }
};

// ---------- Helpers & Persistence ----------

function getTierConfigs() {
  return buildTierConfigs(state.customTargets);
}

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
    showToast('本機儲存空間已滿，建議登入雲端同步並清理舊快取');
  }
}

function loadQuickItems() {
  try {
    const raw = localStorage.getItem(STORAGE_QUICK_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) && parsed.length ? parsed : structuredClone(DEFAULT_QUICK_ITEMS);
  } catch {
    return structuredClone(DEFAULT_QUICK_ITEMS);
  }
}

function saveQuickItems() {
  localStorage.setItem(STORAGE_QUICK_KEY, JSON.stringify(state.quickItems));
  syncPreferencesIfSignedIn();
}

function loadCustomTargets() {
  try {
    const raw = localStorage.getItem(STORAGE_TARGETS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed) return structuredClone(DEFAULT_CUSTOM_TARGETS);
    return {
      ...DEFAULT_CUSTOM_TARGETS,
      ...parsed,
      A: { ...DEFAULT_CUSTOM_TARGETS.A, ...(parsed.A || {}) },
      B: { ...DEFAULT_CUSTOM_TARGETS.B, ...(parsed.B || {}) },
      C: { ...DEFAULT_CUSTOM_TARGETS.C, ...(parsed.C || {}) }
    };
  } catch {
    return structuredClone(DEFAULT_CUSTOM_TARGETS);
  }
}

function saveCustomTargets() {
  localStorage.setItem(STORAGE_TARGETS_KEY, JSON.stringify(state.customTargets));
  syncPreferencesIfSignedIn();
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

function hasAnyDataInMonth(monthObj) {
  const days = monthObj?.days || {};
  return Object.values(days).some((d) => (d?.meals?.length > 0) || (Number(d?.waterMl) > 0));
}

function markMonthDirty(yearMonth) {
  ensureMonth(yearMonth).updatedAt = new Date().toISOString();
  state.dirtyMonths.add(yearMonth);
  saveLocalMonths();
  saveDirtyMonths();
  updateSyncBadge();
  scheduleAutoSync();
}

let autoSyncTimer = null;
function scheduleAutoSync() {
  if (!state.user || !state.isOnline) return;
  clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    syncDirtyMonths(true);
  }, 1000);
}

async function syncPreferencesIfSignedIn() {
  if (!state.user || !state.isOnline) return;
  try {
    await pushUserPreferences(state.user.uid, {
      customTargets: state.customTargets,
      quickItems: state.quickItems
    });
  } catch {
    // Silent fallback; localStorage already saved
  }
}

async function syncDirtyMonths(silent = false) {
  if (state.isSyncing) return;
  if (!state.user) {
    if (!silent) showToast('請先在設定登入 Google 帳號以啟用雲端同步');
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
      await pushUserMonth(state.user.uid, ym, monthData);
      state.dirtyMonths.delete(ym);
    }
    state.deviceSettings.lastSyncedAt = new Date().toISOString();
    saveDeviceSettings(state.deviceSettings);
    saveDirtyMonths();
    if (!silent) showToast('已同步最新紀錄至私人雲端');
  } catch (err) {
    if (!silent) showToast(`雲端同步失敗：${err.message}`);
  } finally {
    state.isSyncing = false;
    updateSyncBadge();
    renderSettingsAuthPanel();
  }
}

async function handleUserSignedIn(user) {
  state.user = user;
  updateSyncBadge();
  renderSettingsAuthPanel();

  if (!user) return;

  try {
    const prefs = await pullUserPreferences(user.uid);
    if (prefs?.customTargets) {
      state.customTargets = {
        ...DEFAULT_CUSTOM_TARGETS,
        ...prefs.customTargets,
        A: { ...DEFAULT_CUSTOM_TARGETS.A, ...(prefs.customTargets.A || {}) },
        B: { ...DEFAULT_CUSTOM_TARGETS.B, ...(prefs.customTargets.B || {}) },
        C: { ...DEFAULT_CUSTOM_TARGETS.C, ...(prefs.customTargets.C || {}) }
      };
      localStorage.setItem(STORAGE_TARGETS_KEY, JSON.stringify(state.customTargets));
    }
    if (Array.isArray(prefs?.quickItems) && prefs.quickItems.length) {
      state.quickItems = prefs.quickItems;
      localStorage.setItem(STORAGE_QUICK_KEY, JSON.stringify(state.quickItems));
    }

    const ym = getYearMonth(state.selectedDate);
    const cloudMonth = await pullUserMonth(user.uid, ym);
    const localMonth = state.months[ym];

    if (cloudMonth) {
      // Cloud wins unless there are unsynced local dirty edits newer than cloud
      if (state.dirtyMonths.has(ym) && hasAnyDataInMonth(localMonth)) {
        await pushUserMonth(user.uid, ym, localMonth);
        state.dirtyMonths.delete(ym);
        saveDirtyMonths();
      } else {
        state.months[ym] = cloudMonth;
        saveLocalMonths();
      }
    } else if (hasAnyDataInMonth(localMonth)) {
      // First-login seamless migration of local guest records
      for (const localYm of Object.keys(state.months)) {
        if (hasAnyDataInMonth(state.months[localYm])) {
          await pushUserMonth(user.uid, localYm, state.months[localYm]);
          state.dirtyMonths.delete(localYm);
        }
      }
      saveDirtyMonths();
      showToast('已自動將本機紀錄遷移至你的 Google 私人雲端！');
    }

    state.deviceSettings.lastSyncedAt = new Date().toISOString();
    saveDeviceSettings(state.deviceSettings);
    updateSyncBadge();
    renderCurrentView();
    renderSettingsAuthPanel();
    renderSettingsQuickList();
    fillCustomTargetInputs();
  } catch (err) {
    showToast(`讀取雲端資料失敗：${err.message}`);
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
  const tierConfigs = getTierConfigs();
  const tierCfg = tierConfigs[day.tier || 'B'];
  document.getElementById('header-date-title').textContent = formatChineseDate(state.selectedDate);
  document.getElementById('header-tier-badge').textContent = tierCfg.badge;
  updateSyncBadge();
}

function updateSyncBadge() {
  const btn = document.getElementById('sync-status-btn');
  const dot = document.getElementById('sync-dot');
  const lbl = document.getElementById('sync-label');
  const pendingCount = state.dirtyMonths.size;

  btn.className = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-label text-label-sm border';
  if (state.isSyncing) {
    btn.classList.add('bg-secondary-container', 'text-on-secondary-container', 'border-secondary/30');
    dot.className = 'w-2 h-2 rounded-full bg-secondary animate-pulse';
    lbl.textContent = '同步中...';
  } else if (!state.isAuthReady) {
    btn.classList.add('bg-surface-container-low', 'text-on-surface-variant', 'border-outline-variant');
    dot.className = 'w-2 h-2 rounded-full bg-outline animate-pulse';
    lbl.textContent = '確認登入中...';
  } else if (!state.user) {
    btn.classList.add('bg-surface-container-low', 'text-on-surface-variant', 'border-outline-variant');
    dot.className = 'w-2 h-2 rounded-full bg-outline';
    lbl.textContent = '未登入';
  } else if (!state.isOnline || pendingCount > 0) {
    btn.classList.add('bg-warning-container', 'text-on-warning-container', 'border-warning/40');
    dot.className = 'w-2 h-2 rounded-full bg-warning';
    lbl.textContent = pendingCount > 0 ? `待同步 (${pendingCount})` : '離線暫存';
  } else {
    btn.classList.add('bg-success-container', 'text-on-success-container', 'border-success/25');
    dot.className = 'w-2 h-2 rounded-full bg-success';
    lbl.textContent = '雲端已同步';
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

// ---------- Computed Snap Nutrition & Hydration ----------

function computeSnapMacros() {
  const s = state.snap;
  const mult = Number(s.portionMult) || 1;
  const waterEqMl = Math.max(0, Math.round((Number(s.liquidMl) || 0) * (Number(s.hydrationFactor) || 0) * mult));

  if (s.manualOverride) {
    return { ...s.manualOverride, waterEqMl: s.manualOverride.waterEqMl ?? waterEqMl };
  }
  const b = s.baseMacros;
  const oil = OIL_MODIFIERS[s.oilKey] || OIL_MODIFIERS.normal;
  const sauce = SAUCE_MODIFIERS[s.sauceKey] || SAUCE_MODIFIERS.half;

  const p = Math.max(0, Math.round(b.p * mult));
  const c = Math.max(0, Math.round((b.c + sauce.cDelta) * mult));
  const fAfterOil = b.f * oil.fMult;
  const f = Math.max(0, Math.round((fAfterOil + sauce.fDelta) * mult));
  const fiber = Math.max(0, Math.round(b.fiber * mult));

  const baseKcalAtOne = b.kcal + (fAfterOil - b.f) * 9 + sauce.cDelta * 4 + sauce.fDelta * 9;
  const kcal = Math.max(0, Math.round(baseKcalAtOne * mult));

  return { kcal, p, c, f, fiber, waterEqMl };
}

// ---------- View 1: Today Dashboard ----------

function renderTodayView() {
  const day = getDayRecord(state.selectedDate);
  const tierConfigs = getTierConfigs();
  const tierCfg = tierConfigs[day.tier || 'B'];
  const totals = sumDayMacros(day);
  const waterPct = Math.round((totals.totalWaterMl / tierCfg.water) * 100);
  const waterOver = totals.totalWaterMl - tierCfg.water;
  const isEmpty = day.meals.length === 0;

  const kcalPct = Math.min(100, Math.round((totals.kcal / tierCfg.kcal) * 100));
  const ringOffset = (314.16 * (1 - kcalPct / 100)).toFixed(1);
  const kcalRemain = tierCfg.kcal - totals.kcal;

  const fatStatus = totals.f > tierCfg.fMax
    ? 'over'
    : totals.f >= tierCfg.fWarn
      ? 'warn'
      : 'ok';

  const fatBarColor = fatStatus === 'over' ? 'bg-error' : fatStatus === 'warn' ? 'bg-warning' : 'bg-primary';
  const fatTextColor = fatStatus === 'over' ? 'text-error' : fatStatus === 'warn' ? 'text-on-warning-container' : 'text-on-surface';

  const loginPromptBanner = state.isAuthReady && !state.user
    ? `
      <section class="bg-primary-container/70 border border-primary/25 rounded-lg p-gutter-md flex items-center justify-between gap-gutter-sm">
        <div class="flex flex-col gap-0.5">
          <span class="font-label text-label-lg text-on-primary-container">目前為本機訪客試用模式</span>
          <span class="font-body text-xs text-on-primary-container/80">登入 Google 帳號即可跨裝置隱私存檔</span>
        </div>
        <button id="banner-google-signin-btn" type="button" class="shrink-0 bg-primary text-on-primary px-3 py-1.5 rounded-full font-label text-label-sm shadow-sm hover:opacity-95">
          Google 登入
        </button>
      </section>
    `
    : '';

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
            ${renderMacroBar('蛋白質', totals.p, tierCfg.p, 'g', 'bg-primary', totals.p >= tierCfg.p ? '達標!' : `缺 ${tierCfg.p - totals.p}g`, totals.p >= tierCfg.p ? 'bg-primary-container text-on-primary-container' : '')}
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

        ${(totals.f >= tierCfg.fWarn && totals.p < tierCfg.p) ? `
          <button type="button" id="fat-alert-rescue-btn" role="alert" class="w-full text-left bg-warning-container border border-warning/45 rounded-DEFAULT p-gutter-md flex items-center justify-between gap-gutter-sm hover:opacity-95">
            <span class="font-label text-label-lg text-on-warning-container text-balance">
              ⚠️ 脂肪已達 ${totals.f}/${tierCfg.f}g（蛋白仍缺 ${tierCfg.p - totals.p}g）！點此看零油自煮補救方案 →
            </span>
          </button>
        ` : ''}
      </section>
    `;

  const mealCardsHtml = day.meals.length === 0
    ? ''
    : day.meals.map((meal) => {
      const weq = inferMealWaterEq(meal);
      return `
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
          <p class="font-mono text-mono-sm text-primary tabular-nums">${meal.kcal.toLocaleString()} kcal · P${meal.p} · C${meal.c} · F${meal.f} · 纖${meal.fiber}${weq > 0 ? ` · 💧+${weq}ml` : ''}</p>
        </div>
      </button>
    `;
    }).join('');

  return `
    ${loginPromptBanner}

    <!-- A / B / C Training Day Switcher -->
    <section aria-label="訓練強度切換" class="flex flex-col gap-1.5">
      <div role="tablist" aria-label="訓練日切換" class="grid grid-cols-3 gap-gutter-xs bg-surface-container-low p-gutter-xs rounded-full border border-outline-variant">
        ${['A', 'B', 'C'].map((k) => {
          const cfg = tierConfigs[k];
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

    <!-- Hydration Widget (Plain Water + Meal Hydration Split, Uncapped) -->
    <section aria-label="每日補水" class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-gutter-xs">
          <span class="material-symbols-outlined text-secondary text-[18px]" aria-hidden="true">water_drop</span>
          <span class="font-label text-label-lg text-on-surface">每日補水</span>
          <span id="hydration-total-text" class="font-mono text-mono-md text-on-secondary-container tabular-nums">${totals.totalWaterMl.toLocaleString()} / ${tierCfg.water.toLocaleString()} ml</span>
        </div>
        <span id="hydration-pct-text" class="font-mono text-mono-sm ${waterOver > 0 ? 'text-primary font-bold' : 'text-on-surface-variant'} tabular-nums">
          ${waterOver > 0 ? `${waterPct}% · 超標 +${waterOver.toLocaleString()} ml` : `${waterPct}%`}
        </span>
      </div>
      <div class="w-full h-2 bg-surface-container-low rounded-full overflow-hidden flex items-center">
        <div class="h-full bg-secondary transition-all duration-300" style="width: ${Math.min(100, Math.round((totals.plainWaterMl / tierCfg.water) * 100))}%;"></div>
        <div class="h-full bg-primary/50 transition-all duration-300" style="width: ${Math.max(0, Math.min(100 - Math.round((totals.plainWaterMl / tierCfg.water) * 100), Math.round((totals.mealWaterMl / tierCfg.water) * 100)))}%;"></div>
      </div>
      <p id="hydration-split-text" class="font-mono text-[11px] text-on-surface-variant tabular-nums">
        純水 ${totals.plainWaterMl.toLocaleString()} ml ＋ 餐飲折算 ${totals.mealWaterMl.toLocaleString()} ml
      </p>
      <div class="grid grid-cols-5 gap-gutter-sm">
        <button type="button" data-water-delta="250" class="col-span-2 bg-surface-container-low border border-outline-variant text-on-surface py-1.5 px-gutter-sm rounded-full font-mono text-mono-md tabular-nums hover:border-secondary/50 active:scale-95 transition-transform">
          +250ml
        </button>
        <button type="button" data-water-delta="500" class="col-span-2 bg-secondary-container text-on-secondary-container border border-secondary/30 py-1.5 px-gutter-sm rounded-full font-mono text-mono-md tabular-nums hover:opacity-90 active:scale-95 transition-transform">
          +500ml
        </button>
        <button type="button" data-water-delta="-250" aria-label="減少純水 250ml" class="col-span-1 bg-surface-container border border-outline-variant text-on-surface-variant py-1.5 px-1 rounded-full font-mono text-mono-sm tabular-nums hover:text-error active:scale-95 transition-transform">
          -250
        </button>
      </div>
    </section>

    <!-- 1-Tap Quick-Add Bar -->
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
          <p class="font-body text-body-md text-on-surface-variant text-xs">自動壓縮輕量縮圖並依補水係數拆算飲料／湯品補水量</p>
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

        <!-- Integrated Dining Context Controls -->
        <div class="bg-surface-container-low border border-outline-variant rounded-DEFAULT p-gutter-sm flex flex-col gap-gutter-sm">
          <div class="flex items-center justify-between">
            <span class="font-label text-label-sm text-on-surface-variant">用餐情境微調（即時重算熱量與油脂）</span>
            ${s.manualOverride ? `<button type="button" id="reset-override-btn" class="font-label text-[11px] text-primary underline">恢復自動計算</button>` : ''}
          </div>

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

        <!-- Integrated Hydration Factor Row -->
        <div class="bg-secondary-container/40 border border-secondary/25 rounded-DEFAULT p-gutter-sm flex flex-col gap-gutter-xs">
          <div class="flex items-center justify-between">
            <span class="font-label text-label-sm text-on-secondary-container">💧 飲品／湯品補水折算</span>
            <span id="snap-water-eq-label" class="font-mono text-mono-sm text-secondary tabular-nums">折算 +${computed.waterEqMl} ml</span>
          </div>
          <div class="flex items-center gap-2">
            <label class="flex items-center gap-1 bg-surface-container border border-outline-variant rounded-DEFAULT px-2 py-1">
              <span class="font-label text-[11px] text-on-surface-variant">液體</span>
              <input id="snap-liquid-input" type="number" min="0" max="2000" step="50" value="${s.liquidMl}" class="w-16 text-right bg-transparent border-0 p-0 font-mono text-mono-sm text-on-surface focus:ring-0" />
              <span class="font-mono text-[11px] text-on-surface-variant">ml</span>
            </label>
            <div class="flex-1 grid grid-cols-2 gap-1">
              ${HYDRATION_FACTORS.map((hf) => {
                const active = Number(s.hydrationFactor) === hf.value;
                return `
                  <button type="button" data-snap-hfactor="${hf.value}" class="py-1 px-1.5 rounded-full font-label text-[11px] border ${active ? 'bg-secondary text-on-primary border-secondary' : 'bg-surface-container border-outline-variant text-on-surface-variant'}">
                    ${hf.shortLabel}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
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

    <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center gap-2">
        <input id="snap-hint-input" type="text" value="${escapeHtml(s.textHint)}" placeholder="沒拍照也可直接打字（例：雞腿便當＋無糖綠茶）" class="flex-1 bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-gutter-sm text-body-md text-on-surface focus:border-primary focus:ring-0" />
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

// ---------- View 3: Rescue & Macro Simulator ----------

function renderRescueView() {
  const day = getDayRecord(state.selectedDate);
  const tierConfigs = getTierConfigs();
  const tierCfg = tierConfigs[day.tier || 'B'];
  const totals = sumDayMacros(day);

  const rem = {
    kcal: Math.max(0, tierCfg.kcal - totals.kcal),
    p: Math.max(0, tierCfg.p - totals.p),
    c: Math.max(0, tierCfg.c - totals.c),
    f: Math.max(0, tierCfg.f - totals.f),
    fiber: Math.max(0, tierCfg.fiber - totals.fiber)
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
  const fatOverAfter = totalFatAfter > tierCfg.fMax;

  const advisoryText = rem.f <= 10
    ? `今日脂肪只剩 ${rem.f}g！以下推薦優先避開高油脂，幫你補齊 ${rem.p}g 蛋白與 ${rem.c}g 碳水`
    : `今日還缺蛋白質 ${rem.p}g、碳水 ${rem.c}g、纖維 ${rem.fiber}g（脂肪尚餘 ${rem.f}g），已依此刻缺口自動配好份量`;

  return `
    <section role="alert" class="${rem.f <= 10 ? 'bg-warning-container border-warning/35 text-on-warning-container' : 'bg-primary-container border-primary/25 text-on-primary-container'} border rounded-lg p-gutter-md">
      <p class="font-label text-label-lg text-balance">${escapeHtml(advisoryText)}</p>
    </section>

    <section class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col gap-gutter-sm">
      <div class="flex items-center justify-between">
        <span class="font-label text-label-lg text-on-surface">
          ${preview ? `預覽疊加：${escapeHtml(preview.title.slice(0, 14))}…` : '點下方卡片「試算看看」預覽疊加效果'}
        </span>
        <span class="font-mono text-mono-md text-primary tabular-nums">
          ${totals.kcal.toLocaleString()}${addKcal ? ` + ${addKcal}` : ''} kcal
        </span>
      </div>

      ${renderGhostBar('蛋白質', totals.p, addP, tierCfg.p, 'bg-primary', 'striped-sage', 'text-primary')}
      ${renderGhostBar('碳水', totals.c, addC, tierCfg.c, 'bg-secondary', 'striped-sage', 'text-on-secondary-container')}
      ${renderGhostBar(`脂肪 (上限 ${tierCfg.fMax}g)`, totals.f, addF, tierCfg.f, totals.f >= tierCfg.fWarn ? 'bg-warning' : 'bg-primary', fatOverAfter ? 'striped-warn' : 'striped-sage', fatOverAfter ? 'text-error font-bold' : 'text-on-warning-container')}
      ${renderGhostBar('膳食纖維', totals.fiber, addFib, tierCfg.fiber, 'bg-primary/70', 'striped-sage', 'text-on-surface-variant')}
    </section>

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

// ---------- View 4: Calendar & Streaks ----------

function renderCalendarView() {
  const ym = state.calendarMonth;
  const [year, month] = ym.split('-').map(Number);
  const monthData = ensureMonth(ym);
  const tierConfigs = getTierConfigs();
  const pTarget = tierConfigs.B.p;
  const fMax = tierConfigs.B.fMax;
  const fiberTarget = tierConfigs.B.fiber;

  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDow = new Date(year, month - 1, 1).getDay();

  const loggedDates = Object.keys(monthData.days)
    .filter((d) => {
      const rec = monthData.days[d];
      return (rec.meals && rec.meals.length > 0) || (rec.waterMl > 0);
    })
    .sort();

  let proteinStreak = 0;
  for (let i = loggedDates.length - 1; i >= 0; i--) {
    const t = sumDayMacros(monthData.days[loggedDates[i]]);
    if (t.p >= pTarget) proteinStreak++;
    else break;
  }

  const mealLoggedDays = loggedDates.filter((d) => (monthData.days[d].meals || []).length > 0);
  const fatOkDays = mealLoggedDays.filter((d) => sumDayMacros(monthData.days[d]).f <= fMax).length;
  const fiberOkDays = mealLoggedDays.filter((d) => sumDayMacros(monthData.days[d]).fiber >= fiberTarget).length;
  const waterLoggedDays = loggedDates.filter((d) => sumDayMacros(monthData.days[d]).totalWaterMl > 0);
  const waterOkDays = waterLoggedDays.filter((d) => {
    const rec = monthData.days[d];
    const cfg = tierConfigs[rec.tier || 'B'];
    return sumDayMacros(rec).totalWaterMl >= cfg.water;
  }).length;

  const fatRate = mealLoggedDays.length ? Math.round((fatOkDays / mealLoggedDays.length) * 100) : 0;
  const fiberRate = mealLoggedDays.length ? Math.round((fiberOkDays / mealLoggedDays.length) * 100) : 0;
  const waterRate = waterLoggedDays.length ? Math.round((waterOkDays / waterLoggedDays.length) * 100) : 0;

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
      if (totals.f > fMax) {
        cellStyle = 'bg-error-container border-error/40 text-on-error-container';
      } else if (totals.p >= pTarget) {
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

  const selDate = state.calendarSelectedDate;
  const selRec = monthData.days[selDate] || { tier: getDefaultTierForDate(selDate), waterMl: 0, meals: [] };
  const selTier = tierConfigs[selRec.tier || 'B'];
  const selTotals = sumDayMacros(selRec);
  const firstThumb = (selRec.meals || []).find((m) => m.thumbnail)?.thumbnail || '';

  return `
    <section aria-label="本月達標統計" class="grid grid-cols-2 gap-gutter-sm items-stretch">
      <article class="bg-primary-container border border-primary/25 rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-primary-container">🔥 蛋白質達標連勝</span>
        <span class="font-headline text-headline-lg text-primary tabular-nums">${proteinStreak} 天</span>
      </article>
      <article class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-surface-variant">🛡️ 本月控油率 (≤${fMax}g)</span>
        <span class="font-headline text-headline-lg text-secondary tabular-nums">${fatRate}%</span>
      </article>
      <article class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-surface-variant">💧 飲水量達標率</span>
        <span class="font-headline text-headline-lg text-secondary tabular-nums">${waterRate}%</span>
      </article>
      <article class="bg-surface-container border border-outline-variant rounded-lg p-gutter-md shadow-sm flex flex-col justify-between gap-1">
        <span class="font-label text-label-sm text-on-surface-variant">🥗 纖維達標率 (≥${fiberTarget}g)</span>
        <span class="font-headline text-headline-lg text-primary tabular-nums">${fiberRate}%</span>
      </article>
    </section>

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
          <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums">P${selTotals.p} · C${selTotals.c} · F${selTotals.f} · 纖${selTotals.fiber}g · 水${selTotals.totalWaterMl.toLocaleString()}ml</p>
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
  document.getElementById('banner-google-signin-btn')?.addEventListener('click', triggerGoogleSignIn);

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
      const waterEqMl = inferMealWaterEq(item);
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
        liquidMl: Number(item.liquidMl) || waterEqMl,
        hydrationFactor: Number(item.hydrationFactor) || (waterEqMl > 0 ? 1.0 : 0),
        waterEqMl,
        note: waterEqMl > 0 ? `1秒快加（含補水 +${waterEqMl}ml）` : '1秒快加',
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
      if (state.deviceSettings.geminiApiKey) {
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
    state.snap.liquidMl = 0;
    state.snap.hydrationFactor = 0;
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

  document.getElementById('snap-liquid-input')?.addEventListener('input', (e) => {
    state.snap.liquidMl = Math.max(0, Math.round(Number(e.target.value) || 0));
    if (state.snap.liquidMl > 0 && state.snap.hydrationFactor === 0) {
      state.snap.hydrationFactor = 0.8;
    }
    if (state.snap.manualOverride) {
      state.snap.manualOverride.waterEqMl = Math.round(state.snap.liquidMl * state.snap.hydrationFactor * state.snap.portionMult);
    }
    const c = computeSnapMacros();
    document.getElementById('snap-water-eq-label').textContent = `折算 +${c.waterEqMl} ml`;
  });

  document.querySelectorAll('[data-snap-hfactor]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.snap.hydrationFactor = Number(btn.dataset.snapHfactor);
      if (state.snap.manualOverride) {
        state.snap.manualOverride.waterEqMl = Math.round(state.snap.liquidMl * state.snap.hydrationFactor * state.snap.portionMult);
      }
      renderCurrentView();
    });
  });

  document.getElementById('snap-portion-slider')?.addEventListener('input', (e) => {
    state.snap.portionMult = Number(e.target.value);
    state.snap.manualOverride = null;
    const computed = computeSnapMacros();
    document.getElementById('snap-mult-label').textContent = `${state.snap.portionMult.toFixed(1)}x ${state.snap.portionMult <= 0.6 ? '(約一半/分食)' : state.snap.portionMult >= 1.3 ? '(加大份量)' : '(一人獨享)'}`;
    document.getElementById('snap-kcal-input').value = computed.kcal;
    document.getElementById('snap-water-eq-label').textContent = `折算 +${computed.waterEqMl} ml`;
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
    const waterNote = finalMacros.waterEqMl > 0
      ? `・補水+${finalMacros.waterEqMl}ml(${state.snap.liquidMl}ml×${state.snap.hydrationFactor}x)`
      : '';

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
      liquidMl: Math.round(state.snap.liquidMl * state.snap.portionMult),
      hydrationFactor: state.snap.hydrationFactor,
      waterEqMl: finalMacros.waterEqMl,
      note: (state.snap.manualOverride
        ? '手動微調定案'
        : `${oilLabel}・${sauceLabel}・${state.snap.portionMult.toFixed(1)}x`) + waterNote,
      thumbnail: state.snap.thumbnail || '',
      createdAt: new Date().toISOString()
    });
    markMonthDirty(getYearMonth(state.selectedDate));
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
      liquidMl: 0,
      hydrationFactor: 0,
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
      apiKey: state.deviceSettings.geminiApiKey,
      model: state.deviceSettings.geminiModel,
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
    state.snap.liquidMl = res.liquidMl;
    state.snap.hydrationFactor = res.hydrationFactor;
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
  const tierConfigs = getTierConfigs();
  const tierCfg = tierConfigs[day.tier || 'B'];
  const totals = sumDayMacros(day);
  const rem = {
    kcal: Math.max(0, tierCfg.kcal - totals.kcal),
    p: Math.max(0, tierCfg.p - totals.p),
    c: Math.max(0, tierCfg.c - totals.c),
    f: Math.max(0, tierCfg.f - totals.f),
    fiber: Math.max(0, tierCfg.fiber - totals.fiber)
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
    if (!state.deviceSettings.geminiApiKey) {
      showToast('請先點右上角設定 Gemini API Key');
      return;
    }
    state.rescue.isLoadingAI = true;
    renderCurrentView();
    try {
      const aiList = await generateRescueMealsWithGemini({
        apiKey: state.deviceSettings.geminiApiKey,
        model: state.deviceSettings.geminiModel,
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
        liquidMl: picked.liquidMl || 0,
        hydrationFactor: picked.hydrationFactor || 0,
        waterEqMl: picked.waterEqMl || 0,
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
  const weq = inferMealWaterEq(meal);

  const modal = document.getElementById('meal-edit-modal');
  const body = document.getElementById('edit-meal-body');
  body.innerHTML = `
    <label class="flex flex-col gap-1">
      <span class="font-label text-label-sm text-on-surface-variant">餐點內容</span>
      <input id="em-title" type="text" value="${escapeHtml(meal.title)}" class="w-full bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-gutter-sm text-body-md" />
    </label>
    <div class="grid grid-cols-3 gap-1.5">
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-on-surface-variant">熱量 kcal</span><input id="em-kcal" type="number" value="${meal.kcal}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-2 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-primary">蛋白 g</span><input id="em-p" type="number" value="${meal.p}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-2 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-secondary">碳水 g</span><input id="em-c" type="number" value="${meal.c}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-2 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-warning">脂肪 g</span><input id="em-f" type="number" value="${meal.f}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-2 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-on-surface-variant">纖維 g</span><input id="em-fib" type="number" value="${meal.fiber}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-2 py-1 font-mono text-xs" /></label>
      <label class="flex flex-col gap-0.5"><span class="font-label text-[11px] text-secondary">折算補水 ml</span><input id="em-water" type="number" value="${weq}" class="bg-surface-container-low border border-outline-variant rounded-DEFAULT px-2 py-1 font-mono text-xs" /></label>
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
    meal.waterEqMl = Math.max(0, Math.round(Number(document.getElementById('em-water').value) || 0));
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

// ---------- Settings Modal & Auth Panel ----------

async function triggerGoogleSignIn() {
  try {
    await signInWithGoogle();
    showToast('Google 帳號登入成功！');
  } catch (err) {
    showToast(err.message);
    showSettingsFeedback(err.message, true);
  }
}

function renderSettingsAuthPanel() {
  const timeEl = document.getElementById('settings-sync-time');
  const panel = document.getElementById('auth-account-panel');
  if (!panel || !timeEl) return;

  if (!state.user) {
    timeEl.textContent = '未登入（僅本機）';
    panel.innerHTML = `
      <p class="font-body text-xs text-on-surface-variant leading-relaxed">
        登入 Google 帳號後，你的飲食紀錄與營養目標會加密隔離開來並自動雲端備份，別人完全看不到。
      </p>
      <button id="modal-google-signin-btn" type="button" class="w-full bg-primary text-on-primary py-gutter-sm px-gutter-md rounded-full font-label text-label-lg shadow-sm hover:opacity-95">
        使用 Google 帳號登入
      </button>
    `;
    document.getElementById('modal-google-signin-btn')?.addEventListener('click', triggerGoogleSignIn);
    return;
  }

  if (state.deviceSettings.lastSyncedAt) {
    const dt = new Date(state.deviceSettings.lastSyncedAt);
    timeEl.textContent = `上次同步：${dt.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;
  } else {
    timeEl.textContent = '已登入雲端';
  }

  panel.innerHTML = `
    <div class="flex items-center gap-gutter-sm bg-surface-container border border-outline-variant rounded-DEFAULT p-gutter-sm">
      ${state.user.photoURL
        ? `<img src="${escapeHtml(state.user.photoURL)}" alt="頭像" class="w-9 h-9 rounded-full border border-outline-variant shrink-0" />`
        : `<div class="w-9 h-9 rounded-full bg-primary-container text-primary flex items-center justify-center font-label text-sm shrink-0">${escapeHtml((state.user.displayName || 'U').slice(0, 1))}</div>`
      }
      <div class="min-w-0 flex-1">
        <p class="font-label text-label-lg text-on-surface truncate">${escapeHtml(state.user.displayName || '已登入使用者')}</p>
        <p class="font-mono text-[11px] text-on-surface-variant truncate">${escapeHtml(state.user.email || state.user.uid)}</p>
      </div>
      <button id="modal-signout-btn" type="button" class="text-xs font-label text-on-surface-variant hover:text-error px-2 py-1">
        登出
      </button>
    </div>
    <div class="grid grid-cols-2 gap-gutter-sm">
      <button id="cloud-pull-btn" type="button" class="bg-surface-container border border-outline-variant text-on-surface py-1.5 px-gutter-sm rounded-full font-label text-label-sm hover:border-primary/40">
        從雲端重整
      </button>
      <button id="manual-sync-btn" type="button" class="bg-primary text-on-primary py-1.5 px-gutter-sm rounded-full font-label text-label-sm shadow-sm hover:opacity-95">
        立即同步雲端
      </button>
    </div>
  `;

  document.getElementById('modal-signout-btn')?.addEventListener('click', async () => {
    await signOutUser();
    state.user = null;
    updateSyncBadge();
    renderSettingsAuthPanel();
    renderCurrentView();
    showToast('已登出 Google 帳號');
  });

  document.getElementById('cloud-pull-btn')?.addEventListener('click', async () => {
    const ym = getYearMonth(state.selectedDate);
    try {
      const cloudMonth = await pullUserMonth(state.user.uid, ym);
      if (!cloudMonth) {
        showSettingsFeedback(`雲端尚無 ${ym} 資料`);
        return;
      }
      state.months[ym] = cloudMonth;
      state.dirtyMonths.delete(ym);
      saveLocalMonths();
      saveDirtyMonths();
      renderCurrentView();
      showSettingsFeedback(`✅ 已從雲端更新 ${ym} 紀錄`);
    } catch (err) {
      showSettingsFeedback(`❌ 讀取失敗：${err.message}`, true);
    }
  });

  document.getElementById('manual-sync-btn')?.addEventListener('click', async () => {
    await syncDirtyMonths(false);
    if (state.dirtyMonths.size === 0) {
      showSettingsFeedback('✅ 已同步至 Firebase 私人雲端');
    }
  });
}

function fillCustomTargetInputs() {
  const ct = state.customTargets;
  document.getElementById('ct-p').value = ct.p;
  document.getElementById('ct-f').value = ct.f;
  document.getElementById('ct-fiber').value = ct.fiber;
  document.getElementById('ct-a-kcal').value = ct.A.kcal;
  document.getElementById('ct-a-c').value = ct.A.c;
  document.getElementById('ct-a-w').value = ct.A.water;
  document.getElementById('ct-b-kcal').value = ct.B.kcal;
  document.getElementById('ct-b-c').value = ct.B.c;
  document.getElementById('ct-b-w').value = ct.B.water;
  document.getElementById('ct-c-kcal').value = ct.C.kcal;
  document.getElementById('ct-c-c').value = ct.C.c;
  document.getElementById('ct-c-w').value = ct.C.water;
}

function openSettingsModal() {
  document.getElementById('set-gemini-key').value = state.deviceSettings.geminiApiKey;
  document.getElementById('set-gemini-model').value = state.deviceSettings.geminiModel;
  fillCustomTargetInputs();
  renderSettingsAuthPanel();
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

function renderSettingsQuickList() {
  const list = document.getElementById('settings-quick-list');
  list.innerHTML = state.quickItems.map((item) => {
    const weq = inferMealWaterEq(item);
    return `
      <li class="flex items-center justify-between bg-surface-container-low border border-outline-variant rounded-DEFAULT px-gutter-md py-gutter-xs">
        <span class="font-body text-body-md text-on-surface">${escapeHtml(item.name)} · P${item.p}g / ${item.kcal}kcal${weq > 0 ? ` / 💧${weq}ml` : ''}</span>
        <button type="button" data-del-quick="${escapeHtml(item.id)}" aria-label="移除項目" class="text-on-surface-variant hover:text-error">
          <span class="material-symbols-outlined text-[18px]">delete</span>
        </button>
      </li>
    `;
  }).join('');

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
  if (!el) return;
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
    if (state.user && state.dirtyMonths.size > 0 && state.isOnline) {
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

  const collectDeviceSettings = () => {
    state.deviceSettings = {
      ...state.deviceSettings,
      geminiApiKey: document.getElementById('set-gemini-key').value.trim(),
      geminiModel: document.getElementById('set-gemini-model').value
    };
    saveDeviceSettings(state.deviceSettings);
  };

  document.getElementById('save-settings-btn').addEventListener('click', () => {
    collectDeviceSettings();
    showToast('AI 設定已儲存至此手機');
  });

  document.getElementById('test-gemini-btn').addEventListener('click', async () => {
    collectDeviceSettings();
    try {
      await testGeminiConnection({
        apiKey: state.deviceSettings.geminiApiKey,
        model: state.deviceSettings.geminiModel
      });
      showToast(`✅ Gemini (${state.deviceSettings.geminiModel}) 連線正常`);
    } catch (err) {
      showToast(`❌ Gemini 連線失敗：${err.message}`);
    }
  });

  document.getElementById('toggle-targets-btn').addEventListener('click', () => {
    const form = document.getElementById('custom-targets-form');
    const chev = document.getElementById('targets-chevron');
    form.classList.toggle('hidden');
    chev.textContent = form.classList.contains('hidden') ? 'expand_more' : 'expand_less';
  });

  document.getElementById('custom-targets-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.customTargets = {
      p: Number(document.getElementById('ct-p').value) || DEFAULT_CUSTOM_TARGETS.p,
      f: Number(document.getElementById('ct-f').value) || DEFAULT_CUSTOM_TARGETS.f,
      fiber: Number(document.getElementById('ct-fiber').value) || DEFAULT_CUSTOM_TARGETS.fiber,
      A: {
        kcal: Number(document.getElementById('ct-a-kcal').value) || DEFAULT_CUSTOM_TARGETS.A.kcal,
        c: Number(document.getElementById('ct-a-c').value) || DEFAULT_CUSTOM_TARGETS.A.c,
        water: Number(document.getElementById('ct-a-w').value) || DEFAULT_CUSTOM_TARGETS.A.water
      },
      B: {
        kcal: Number(document.getElementById('ct-b-kcal').value) || DEFAULT_CUSTOM_TARGETS.B.kcal,
        c: Number(document.getElementById('ct-b-c').value) || DEFAULT_CUSTOM_TARGETS.B.c,
        water: Number(document.getElementById('ct-b-w').value) || DEFAULT_CUSTOM_TARGETS.B.water
      },
      C: {
        kcal: Number(document.getElementById('ct-c-kcal').value) || DEFAULT_CUSTOM_TARGETS.C.kcal,
        c: Number(document.getElementById('ct-c-c').value) || DEFAULT_CUSTOM_TARGETS.C.c,
        water: Number(document.getElementById('ct-c-w').value) || DEFAULT_CUSTOM_TARGETS.C.water
      }
    };
    saveCustomTargets();
    renderCurrentView();
    showToast('已更新個人營養與飲水目標！');
  });

  document.getElementById('reset-targets-btn').addEventListener('click', () => {
    state.customTargets = structuredClone(DEFAULT_CUSTOM_TARGETS);
    fillCustomTargetInputs();
    saveCustomTargets();
    renderCurrentView();
    showToast('已恢復 64kg 預設基準');
  });

  document.getElementById('download-md-btn').addEventListener('click', () => {
    const ym = getYearMonth(state.selectedDate);
    const md = generateMonthlyMarkdown(ym, ensureMonth(ym), state.customTargets);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `飲食紀錄_${ym}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast(`已下載 飲食紀錄_${ym}.md`);
  });

  document.getElementById('download-json-btn').addEventListener('click', () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      customTargets: state.customTargets,
      quickItems: state.quickItems,
      months: state.months
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `chef-backup-${getLocalTodayString()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('已下載 JSON 備份');
  });

  document.getElementById('import-json-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.months && typeof parsed.months === 'object') {
        state.months = { ...state.months, ...parsed.months };
        for (const ym of Object.keys(parsed.months)) {
          state.dirtyMonths.add(ym);
        }
        saveLocalMonths();
        saveDirtyMonths();
      }
      if (parsed.customTargets) {
        state.customTargets = { ...DEFAULT_CUSTOM_TARGETS, ...parsed.customTargets };
        saveCustomTargets();
      }
      if (Array.isArray(parsed.quickItems) && parsed.quickItems.length) {
        state.quickItems = parsed.quickItems;
        saveQuickItems();
      }
      renderCurrentView();
      fillCustomTargetInputs();
      renderSettingsQuickList();
      scheduleAutoSync();
      showToast('已從 JSON 還原資料');
    } catch {
      showToast('JSON 檔案格式無效');
    }
  });

  document.getElementById('toggle-add-quick-btn').addEventListener('click', () => {
    document.getElementById('add-quick-form').classList.toggle('hidden');
  });

  document.getElementById('add-quick-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('nq-name').value.trim();
    if (!name) return;
    const waterEqMl = Math.max(0, Math.round(Number(document.getElementById('nq-water').value) || 0));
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
      fiber: Math.max(0, Math.round(Number(document.getElementById('nq-fib').value) || 0)),
      liquidMl: waterEqMl,
      hydrationFactor: waterEqMl > 0 ? 1.0 : 0,
      waterEqMl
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
    if (state.user && state.dirtyMonths.size > 0) {
      syncDirtyMonths(true);
    }
  });
  window.addEventListener('offline', () => {
    state.isOnline = false;
    updateSyncBadge();
  });
}

// ---------- Boot ----------

function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  state.months = loadLocalMonths();
  state.quickItems = loadQuickItems();
  state.customTargets = loadCustomTargets();
  state.dirtyMonths = loadDirtyMonths();

  const today = getLocalTodayString();
  state.selectedDate = today;
  state.calendarMonth = getYearMonth(today);
  state.calendarSelectedDate = today;

  bindGlobalEvents();
  updateNavTabs();
  renderCurrentView();

  observeAuth((user) => {
    state.isAuthReady = true;
    handleUserSignedIn(user);
  });
}

boot();
