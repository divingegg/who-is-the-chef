export const FIXED_TARGETS = {
  p: 96,
  pIdealMin: 100,
  pIdealMax: 120,
  fMin: 55,
  fTarget: 60,
  fMax: 65,
  fWarn: 50,
  fiber: 25
};

export const DEFAULT_CUSTOM_TARGETS = {
  p: 96,
  f: 60,
  fiber: 25,
  A: { kcal: 2000, c: 215, water: 2200 },
  B: { kcal: 2225, c: 265, water: 2500 },
  C: { kcal: 2550, c: 325, water: 3000 }
};

export const BASE_TIER_META = {
  A: {
    key: 'A',
    label: 'A 休息日',
    badge: 'A級・休息恢復',
    desc: '無重訓無球局｜控澱粉防囤脂，蛋白質穩定達標'
  },
  B: {
    key: 'B',
    label: 'B 重訓日',
    badge: 'B級・標準重訓',
    desc: '60min 重訓或單場球局｜碳水集中訓練前後補肝醣'
  },
  C: {
    key: 'C',
    label: 'C 連戰日',
    badge: 'C級・連戰與登山備賽',
    desc: '3hr 男網排球／週末連戰／登山｜嚴禁砍碳水防腿軟'
  }
};

export function buildTierConfigs(customTargets = null) {
  const ct = customTargets || DEFAULT_CUSTOM_TARGETS;
  const p = Math.max(10, Number(ct.p) || DEFAULT_CUSTOM_TARGETS.p);
  const f = Math.max(10, Number(ct.f) || DEFAULT_CUSTOM_TARGETS.f);
  const fiber = Math.max(5, Number(ct.fiber) || DEFAULT_CUSTOM_TARGETS.fiber);

  const configs = {};
  for (const k of ['A', 'B', 'C']) {
    const meta = BASE_TIER_META[k];
    const t = ct[k] || DEFAULT_CUSTOM_TARGETS[k];
    const kcal = Math.max(500, Number(t.kcal) || DEFAULT_CUSTOM_TARGETS[k].kcal);
    const c = Math.max(20, Number(t.c) || DEFAULT_CUSTOM_TARGETS[k].c);
    const water = Math.max(500, Number(t.water) || DEFAULT_CUSTOM_TARGETS[k].water);
    configs[k] = {
      ...meta,
      kcal,
      kcalRange: `${Math.max(0, kcal - 100).toLocaleString()}–${(kcal + 100).toLocaleString()}`,
      p,
      c,
      cRange: `${Math.max(0, c - 15)}–${c + 15}`,
      f,
      fRange: `${Math.max(0, f - 5)}–${f + 5}`,
      fWarn: Math.round(f * 0.83),
      fMax: f + 5,
      fiber,
      water
    };
  }
  return configs;
}

export const TIER_CONFIGS = buildTierConfigs(DEFAULT_CUSTOM_TARGETS);

export const HYDRATION_FACTORS = [
  { key: '1.0', value: 1.0, label: '1.0x 豆漿/奶/乳清/水', shortLabel: '1.0x 奶/豆漿/水' },
  { key: '0.8', value: 0.8, label: '0.8x 無糖茶/黑咖/清湯', shortLabel: '0.8x 無糖茶咖/清湯' },
  { key: '0.6', value: 0.6, label: '0.6x 含糖飲/外食鹹湯', shortLabel: '0.6x 含糖/鹹湯' },
  { key: '0.0', value: 0.0, label: '0.0x 酒精/濃湯/非飲品', shortLabel: '0.0x 不計補水' }
];

export const DEFAULT_QUICK_ITEMS = [
  {
    id: 'qa-soymilk',
    name: '無糖豆漿 400ml',
    shortName: '無糖豆漿',
    icon: 'local_drink',
    mealType: '點心',
    source: '外食',
    kcal: 135,
    p: 14,
    c: 6,
    f: 6,
    fiber: 3,
    liquidMl: 400,
    hydrationFactor: 1.0,
    waterEqMl: 400
  },
  {
    id: 'qa-whey',
    name: '乳清蛋白 1匙(泡300ml)',
    shortName: '乳清蛋白',
    icon: 'fitness_center',
    mealType: '點心',
    source: '自煮',
    kcal: 120,
    p: 25,
    c: 3,
    f: 1,
    fiber: 0,
    liquidMl: 300,
    hydrationFactor: 1.0,
    waterEqMl: 300
  },
  {
    id: 'qa-americano',
    name: '大杯冰美式/無糖茶',
    shortName: '大冰美/茶',
    icon: 'coffee',
    mealType: '早餐',
    source: '外食',
    kcal: 15,
    p: 1,
    c: 2,
    f: 0,
    fiber: 0,
    liquidMl: 350,
    hydrationFactor: 0.8,
    waterEqMl: 280
  },
  {
    id: 'qa-chicken',
    name: '舒肥雞胸肉 1包',
    shortName: '雞胸肉',
    icon: 'restaurant',
    mealType: '點心',
    source: '外食',
    kcal: 130,
    p: 24,
    c: 2,
    f: 2,
    fiber: 0,
    liquidMl: 0,
    hydrationFactor: 0,
    waterEqMl: 0
  },
  {
    id: 'qa-rice',
    name: '白飯 1碗 (200g)',
    shortName: '白飯1碗',
    icon: 'rice_bowl',
    mealType: '晚餐',
    source: '自煮',
    kcal: 280,
    p: 5,
    c: 62,
    f: 1,
    fiber: 1,
    liquidMl: 0,
    hydrationFactor: 0,
    waterEqMl: 0
  },
  {
    id: 'qa-eggs',
    name: '水煮蛋 2顆',
    shortName: '水煮蛋2顆',
    icon: 'egg',
    mealType: '點心',
    source: '自煮',
    kcal: 145,
    p: 13,
    c: 1,
    f: 10,
    fiber: 0,
    liquidMl: 0,
    hydrationFactor: 0,
    waterEqMl: 0
  }
];

export const OIL_MODIFIERS = {
  low: { key: 'low', label: '🏠 自煮少油', fMult: 0.7 },
  normal: { key: 'normal', label: '🏪 外食一般', fMult: 1.0 },
  high: { key: 'high', label: '🔥 油炸重油', fMult: 1.3 }
};

export const SAUCE_MODIFIERS = {
  none: { key: 'none', label: '🚫 去醬不沾', cDelta: -6, fDelta: -4 },
  half: { key: 'half', label: '💧 醬汁半沾', cDelta: 0, fDelta: 0 },
  full: { key: 'full', label: '🥄 醬汁全吃', cDelta: 8, fDelta: 5 }
};

export const MEAL_TYPES = ['早餐', '早午餐', '午餐', '點心', '晚餐'];

export function getDefaultTierForDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  if (dow === 3 || dow === 6) return 'C';
  if (dow === 0) return 'A';
  return 'B';
}

export function getDefaultMealTypeByHour() {
  const h = new Date().getHours();
  if (h < 10) return '早餐';
  if (h < 12) return '早午餐';
  if (h < 14) return '午餐';
  if (h < 17) return '點心';
  return '晚餐';
}

export function formatChineseDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekNames = ['日', '一', '二', '三', '四', '五', '六'];
  return `${m}月${d}日 星期${weekNames[dt.getDay()]}`;
}

export function getLocalTodayString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function inferMealWaterEq(meal) {
  if (!meal) return 0;
  if (typeof meal.waterEqMl === 'number' && !Number.isNaN(meal.waterEqMl)) {
    return Math.max(0, Math.round(meal.waterEqMl));
  }
  const title = String(meal.title || '');
  if (title.includes('無糖豆漿')) return 400;
  if (title.includes('乳清')) return 300;
  if (title.includes('美式') || title.includes('黑咖啡') || title.includes('無糖茶')) return 280;
  if (title.includes('有糖紅茶') || title.includes('紅茶') || title.includes('奶茶')) return 210;
  return 0;
}

export function sumDayMacros(dayData) {
  const meals = (dayData && Array.isArray(dayData.meals)) ? dayData.meals : [];
  const plainWaterMl = Math.max(0, Math.round(Number(dayData?.waterMl) || 0));
  const acc = meals.reduce(
    (sum, meal) => {
      sum.kcal += Number(meal.kcal) || 0;
      sum.p += Number(meal.p) || 0;
      sum.c += Number(meal.c) || 0;
      sum.f += Number(meal.f) || 0;
      sum.fiber += Number(meal.fiber) || 0;
      sum.mealWaterMl += inferMealWaterEq(meal);
      return sum;
    },
    { kcal: 0, p: 0, c: 0, f: 0, fiber: 0, mealWaterMl: 0 }
  );
  return {
    ...acc,
    plainWaterMl,
    totalWaterMl: plainWaterMl + acc.mealWaterMl
  };
}
