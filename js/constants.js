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

export const TIER_CONFIGS = {
  A: {
    key: 'A',
    label: 'A 休息日',
    badge: 'A級・休息恢復',
    kcal: 2000,
    kcalRange: '1,950–2,050',
    p: 96,
    c: 215,
    cRange: '200–230',
    f: 60,
    fRange: '55–65',
    fiber: 25,
    water: 2200,
    desc: '無重訓無球局｜控澱粉防囤脂，蛋白質固定 ≥96g'
  },
  B: {
    key: 'B',
    label: 'B 重訓日',
    badge: 'B級・標準重訓',
    kcal: 2225,
    kcalRange: '2,150–2,300',
    p: 96,
    c: 265,
    cRange: '250–280',
    f: 60,
    fRange: '55–65',
    fiber: 25,
    water: 2500,
    desc: '60min 重訓或單場球局｜碳水集中訓練前後補肝醣'
  },
  C: {
    key: 'C',
    label: 'C 連戰日',
    badge: 'C級・連戰與登山備賽',
    kcal: 2550,
    kcalRange: '2,400–2,700+',
    p: 96,
    c: 325,
    cRange: '300–350+',
    f: 60,
    fRange: '55–65',
    fiber: 25,
    water: 3000,
    desc: '3hr 男網排球／週末連戰／登山｜嚴禁砍碳水防腿軟'
  }
};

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
    fiber: 3
  },
  {
    id: 'qa-whey',
    name: '乳清蛋白 1匙',
    shortName: '乳清蛋白',
    icon: 'fitness_center',
    mealType: '點心',
    source: '自煮',
    kcal: 120,
    p: 25,
    c: 3,
    f: 1,
    fiber: 0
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
    fiber: 0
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
    fiber: 1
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
    fiber: 0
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
  if (dow === 3 || dow === 6) return 'C'; // Wed & Sat fixed volleyball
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

export function sumDayMacros(dayData) {
  const meals = (dayData && Array.isArray(dayData.meals)) ? dayData.meals : [];
  return meals.reduce(
    (acc, meal) => {
      acc.kcal += Number(meal.kcal) || 0;
      acc.p += Number(meal.p) || 0;
      acc.c += Number(meal.c) || 0;
      acc.f += Number(meal.f) || 0;
      acc.fiber += Number(meal.fiber) || 0;
      return acc;
    },
    { kcal: 0, p: 0, c: 0, f: 0, fiber: 0 }
  );
}
