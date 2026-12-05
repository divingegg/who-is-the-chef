const HOME_BASES = [
  {
    id: 'home-airfry-chicken',
    title: '紅椒粉蒜香氣炸雞胸 + 微波蒜香青江菜',
    badge: '15分鐘雙機同步',
    prepNote: '氣炸鍋烤 180°C 12 分鐘 + 微波爐高火加蓋燙青菜 2 分鐘，零額外用油',
    baseP: 46,
    baseC: 6,
    baseF: 3,
    baseFiber: 5,
    carbPairing: 'rice'
  },
  {
    id: 'home-miso-tilapia',
    title: '微波味噌味醂鯛魚片 + 嫩豆腐 + 鴻喜菇',
    badge: '10分鐘一碗蒸煮',
    prepNote: '鯛魚片鋪在豆腐與菇類上加蓋微波 4 分鐘，利用蔬菜水氣蒸熟極嫩不柴',
    baseP: 42,
    baseC: 8,
    baseF: 3,
    baseFiber: 4,
    carbPairing: 'rice'
  },
  {
    id: 'home-curry-yogurt-chicken',
    title: '咖哩優格醃氣炸雞里肌 + 微波青花菜',
    badge: '14分鐘減鹽提鮮',
    prepNote: '無糖優格配咖哩粉醃雞里肌鎖水氣炸，青花菜帶水微波 2 分鐘灑火山鹽',
    baseP: 48,
    baseC: 7,
    baseF: 4,
    baseFiber: 6,
    carbPairing: 'sweetpotato'
  },
  {
    id: 'home-cooker-pork-egg',
    title: '電鍋清蒸瘦豬里肌片 + 雙蛋蒸豆腐 + 高麗菜',
    badge: '20分鐘電鍋一鍋出',
    prepNote: '外鍋 1 杯水全自動蒸熟，起鍋點幾滴辣椒油或米酒胡椒提香',
    baseP: 44,
    baseC: 9,
    baseF: 7,
    baseFiber: 5,
    carbPairing: 'rice'
  },
  {
    id: 'home-shrimp-egg-veggie',
    title: '微波蒜香蝦仁豆腐蒸蛋 + 燙雙份菠菜',
    badge: '8分鐘極速免開火',
    prepNote: '雞蛋2顆+無糖豆漿調蛋液微波低火蒸熟，搭配去殼蝦仁零油高蛋白',
    baseP: 40,
    baseC: 5,
    baseF: 5,
    baseFiber: 6,
    carbPairing: 'sweetpotato'
  },
  {
    id: 'home-airfry-thigh-trim',
    title: '去皮氣炸雞腿排 + 微波雙色花椰菜玉米筍',
    badge: '16分鐘多汁控脂',
    prepNote: '雞腿去皮灑黑胡椒與五香粉氣炸逼出多餘油脂，蔬菜微波免洗炒鍋',
    baseP: 38,
    baseC: 9,
    baseF: 9,
    baseFiber: 6,
    carbPairing: 'rice'
  }
];

const OUT_BASES = [
  {
    id: 'out-711-double-chicken',
    title: '超商雙舒肥雞胸 + 400ml無糖高纖豆漿 + 和風生菜(半醬)',
    badge: '超商零油高蛋白',
    prepNote: '極低脂高蛋白黃金組合，生菜和風醬減半避免多餘油脂',
    baseP: 56,
    baseC: 14,
    baseF: 6,
    baseFiber: 7,
    carbPairing: 'onigiri'
  },
  {
    id: 'out-salt-chicken',
    title: '鹽水雞(去皮雞胸雙份 + 花椰菜 + 玉米筍 + 杏鮑菇)',
    badge: '夜市/外食高纖救援',
    prepNote: '請老闆去皮、不淋雞油只用胡椒與半份蒜水，補齊蛋白與大量纖維',
    baseP: 48,
    baseC: 12,
    baseF: 5,
    baseFiber: 8,
    carbPairing: 'sweetpotato'
  },
  {
    id: 'out-subway-chicken',
    title: '潛艇堡 6吋嫩烤雞胸(去美乃滋/加生菜雙份) + 無糖豆漿',
    badge: '外食零負擔備賽',
    prepNote: '醬料選黃芥末或紅酒醋，完全避開凱撒／美乃滋等隱形油脂',
    baseP: 39,
    baseC: 48,
    baseF: 6,
    baseFiber: 6,
    carbPairing: 'onigiri'
  },
  {
    id: 'out-udon-shrimp',
    title: '清湯烏龍麵(選鮮蝦/雞胸雙份加點燙青菜)',
    badge: '熱湯好消化補肝醣',
    prepNote: '避開豚骨與炸天婦羅，選柴魚昆布清湯＋加點溏心蛋或水煮蛋',
    baseP: 36,
    baseC: 68,
    baseF: 5,
    baseFiber: 4,
    carbPairing: 'banana'
  },
  {
    id: 'out-healthy-bento',
    title: '水煮健康餐盒(舒肥雞胸 + 雙份水煮青菜 + 紫米飯)',
    badge: '上班族最穩救援',
    prepNote: '若已接近脂肪上限，餐盒附的油醋醬或堅果可先留一半不吃',
    baseP: 38,
    baseC: 65,
    baseF: 7,
    baseFiber: 7,
    carbPairing: 'onigiri'
  },
  {
    id: 'out-luwei-lean',
    title: '清湯滷味(滷雞胸/里肌 + 板豆腐 + 雙份葉菜菇類)',
    badge: '客製高纖補蛋白',
    prepNote: '不加香油、沙茶與花生粉，主食選冬粉或蒸煮麵（不喝滷湯）',
    baseP: 42,
    baseC: 18,
    baseF: 6,
    baseFiber: 8,
    carbPairing: 'udon'
  }
];

function addCarbSide(base, remC, remP, remF) {
  let title = base.title;
  let p = base.baseP;
  let c = base.baseC;
  let f = base.baseF;
  let fiber = base.baseFiber;

  const needC = Math.max(0, remC - c);

  if (base.carbPairing === 'rice') {
    let bowls = 1;
    if (needC >= 105) bowls = 2;
    else if (needC >= 75) bowls = 1.5;
    else if (needC >= 40) bowls = 1;
    else if (needC >= 20) bowls = 0.5;
    else bowls = 0;

    if (bowls > 0) {
      title += ` + 白飯 ${bowls} 碗`;
      p += Math.round(bowls * 5);
      c += Math.round(bowls * 62);
      f += Math.round(bowls * 1);
      fiber += Math.round(bowls * 1);
    }
  } else if (base.carbPairing === 'sweetpotato') {
    let grams = 0;
    if (needC >= 80) grams = 300;
    else if (needC >= 45) grams = 200;
    else if (needC >= 22) grams = 120;
    if (grams > 0) {
      const units = grams / 100;
      title += ` + 蒸地瓜 ${grams}g`;
      p += Math.round(units * 2);
      c += Math.round(units * 28);
      fiber += Math.round(units * 3);
    }
  } else if (base.carbPairing === 'onigiri') {
    let count = 0;
    if (needC >= 70) count = 2;
    else if (needC >= 30) count = 1;
    if (count > 0) {
      title += ` + 御飯糰 ${count} 顆`;
      p += count * 5;
      c += count * 38;
      f += count * 2;
      fiber += count * 1;
    }
  } else if (base.carbPairing === 'banana') {
    if (needC >= 25) {
      const count = needC >= 50 ? 2 : 1;
      title += ` + 香蕉 ${count} 根`;
      p += count * 1;
      c += count * 27;
      fiber += count * 3;
    }
  } else if (base.carbPairing === 'udon') {
    if (needC >= 35) {
      title += ' + 蒸煮麵/烏龍麵 1 份';
      p += 6;
      c += 48;
      f += 1;
      fiber += 2;
    }
  }

  // If protein deficit is still >= 20g and fat allows, append whey/egg white boost
  if (remP - p >= 20) {
    title += ' + 乳清蛋白 1 匙';
    p += 24;
    c += 3;
    f += 1;
  }

  // Ensure fat stays within safe buffer if possible
  const kcal = p * 4 + c * 4 + f * 9;
  return {
    id: `${base.id}-${Date.now()}`,
    title,
    badge: base.badge,
    prepNote: base.prepNote,
    source: base.id.startsWith('home') ? '自煮' : '外食',
    kcal,
    p,
    c,
    f,
    fiber,
    overFatRisk: f > remF + 3
  };
}

export function buildDynamicRescueList(rem, sourceType = 'home', batchIndex = 0) {
  const pool = sourceType === 'home' ? HOME_BASES : OUT_BASES;
  // Filter candidates whose base fat stays gentle relative to remaining fat allowance
  const safeFatCeiling = Math.max(8, rem.f + 3);
  let candidates = pool.filter((item) => item.baseF <= safeFatCeiling);
  if (candidates.length < 2) {
    candidates = [...pool].sort((a, b) => a.baseF - b.baseF);
  }

  const total = candidates.length;
  const start = (batchIndex * 2) % total;
  const picked = [];
  for (let i = 0; i < Math.min(3, total); i++) {
    picked.push(candidates[(start + i) % total]);
  }

  return picked.map((base) => addCarbSide(base, rem.c, rem.p, rem.f));
}
