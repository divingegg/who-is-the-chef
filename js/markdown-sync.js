import { FIXED_TARGETS, TIER_CONFIGS, sumDayMacros } from './constants.js';

export function generateMonthlyMarkdown(yearMonth, monthData) {
  const [year, month] = yearMonth.split('-').map(Number);
  const daysMap = monthData?.days || {};
  const sortedDates = Object.keys(daysMap)
    .filter((d) => {
      const day = daysMap[d];
      return (day?.meals?.length > 0) || (day?.waterMl > 0) || Boolean(day?.activityNote);
    })
    .sort();

  const lines = [];
  lines.push(`# 飲食紀錄｜${year} 年 ${month} 月`);
  lines.push('');
  lines.push('> 基準參照：[營養目標與常用基準.md](./營養目標與常用基準.md) ｜ 自煮配置：[廚房基準.md](./廚房基準.md)');
  lines.push('');
  lines.push('## 本月目標速覽');
  lines.push('');
  lines.push(`- **蛋白質**：**≥ ${FIXED_TARGETS.p} g** *(理想 ${FIXED_TARGETS.pIdealMin}–${FIXED_TARGETS.pIdealMax} g)* ｜ **脂肪**：**${FIXED_TARGETS.fMin}～${FIXED_TARGETS.fMax} g** ｜ **膳食纖維**：**≥ ${FIXED_TARGETS.fiber} g**`);
  lines.push('- **熱量／碳水依活動分級**：**休息日** `1,950–2,050 kcal / 200–230g` ｜ **標準訓練日** `2,150–2,300 kcal / 250–280g` ｜ **高強度球賽・連戰・登山日** `2,400–2,700+ kcal / 300–350+g`');
  lines.push('- **記錄說明**：表中單一數值採估算區間之中間值，熱量欄附註估算區間供參考（由「大廚是誰 PWA」自動同步）。');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 月度每日總結一覽表');
  lines.push('');
  lines.push('| 日期 | 當日活動／運動 | 總熱量 (kcal) | 碳水 (g) | 蛋白質 (g) | 脂肪 (g) | 纖維 (g) | 飲水 (ml) | 蛋白質達標 (≥96g) | 當日重點摘要 |');
  lines.push('| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');

  const weekNames = ['日', '一', '二', '三', '四', '五', '六'];
  for (const dateStr of sortedDates) {
    const day = daysMap[dateStr];
    const [yy, mm, dd] = dateStr.split('-').map(Number);
    const dow = weekNames[new Date(yy, mm - 1, dd).getDay()];
    const tierKey = day.tier || 'B';
    const tierCfg = TIER_CONFIGS[tierKey] || TIER_CONFIGS.B;
    const totals = sumDayMacros(day);
    const water = Number(day.waterMl) || 0;
    const activity = day.activityNote
      ? `【${tierKey}級】${day.activityNote}`
      : `【${tierCfg.badge}】`;

    const pGap = FIXED_TARGETS.p - totals.p;
    const pStatus = pGap <= 0
      ? `✅ 達標 (${totals.p}g)`
      : `進行中 (尚差 ${pGap}g)`;

    const summaryNotes = [];
    if (totals.f > FIXED_TARGETS.fMax) summaryNotes.push(`脂肪偏高 (${totals.f}g)`);
    else if (totals.f >= FIXED_TARGETS.fWarn) summaryNotes.push(`脂肪接近上限 (${totals.f}/${tierCfg.f}g)`);
    if (totals.fiber < FIXED_TARGETS.fiber) summaryNotes.push(`纖維尚缺 ${FIXED_TARGETS.fiber - totals.fiber}g`);
    if (water >= tierCfg.water) summaryNotes.push(`飲水達標 (${water}ml)`);
    else if (water > 0) summaryNotes.push(`飲水 ${water}/${tierCfg.water}ml`);
    const summaryText = summaryNotes.length ? summaryNotes.join('；') : '營養節奏平穩';

    lines.push(
      `| ${dateStr} (${dow}) | ${escapeCell(activity)} | ${totals.kcal.toLocaleString()} | ${totals.c} | ${totals.p} | ${totals.f} | ${totals.fiber} | ${water.toLocaleString()} / ${tierCfg.water.toLocaleString()} | ${pStatus} | ${escapeCell(summaryText)} |`
    );
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 每日餐點明細');

  for (const dateStr of [...sortedDates].reverse()) {
    const day = daysMap[dateStr];
    const [yy, mm, dd] = dateStr.split('-').map(Number);
    const dow = weekNames[new Date(yy, mm - 1, dd).getDay()];
    const tierKey = day.tier || 'B';
    const tierCfg = TIER_CONFIGS[tierKey] || TIER_CONFIGS.B;
    const totals = sumDayMacros(day);
    const water = Number(day.waterMl) || 0;

    lines.push('');
    lines.push(`### ${dateStr}（${dow}）｜ ${tierCfg.badge}`);
    if (day.activityNote) {
      lines.push(`> 活動行程：${day.activityNote}`);
    }
    lines.push('');
    lines.push('| 餐別 | 餐點內容（外食／自煮） | 熱量 (kcal) | 碳水 (g) | 蛋白質 (g) | 脂肪 (g) | 纖維 (g) | 重點備註 |');
    lines.push('| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |');

    const meals = day.meals || [];
    if (meals.length === 0) {
      lines.push('| *(尚無餐點)* | - | 0 | 0 | 0 | 0 | 0 | - |');
    } else {
      for (const m of meals) {
        const kcalDisplay = m.kcalRange ? `${m.kcal.toLocaleString()} (${m.kcalRange})` : `${m.kcal.toLocaleString()}`;
        const content = `【${m.source || '外食'}】${m.title}`;
        lines.push(
          `| ${escapeCell(m.mealType || '餐點')} | ${escapeCell(content)} | ${kcalDisplay} | ${m.c} | ${m.p} | ${m.f} | ${m.fiber} | ${escapeCell(m.note || '-')} |`
        );
      }
    }

    const pRem = Math.max(0, FIXED_TARGETS.p - totals.p);
    const cRem = Math.max(0, tierCfg.c - totals.c);
    const fRem = tierCfg.f - totals.f;
    const fibRem = Math.max(0, FIXED_TARGETS.fiber - totals.fiber);
    const tailNote = `蛋白尚缺 ${pRem}g、碳水尚缺 ${cRem}g、纖維缺 ${fibRem}g、脂肪${fRem >= 0 ? `剩 ${fRem}g` : `超標 ${Math.abs(fRem)}g`}、飲水 ${water.toLocaleString()}/${tierCfg.water.toLocaleString()}ml`;

    lines.push(
      `| **當日累計 / ${tierKey}級目標** | **進度追蹤** | **${totals.kcal.toLocaleString()}** / ${tierCfg.kcalRange} | **${totals.c}** / ${tierCfg.cRange} | **${totals.p}** / ≥${FIXED_TARGETS.p} | **${totals.f}** / ${tierCfg.fRange} | **${totals.fiber}** / ≥${FIXED_TARGETS.fiber} | ${tailNote} |`
    );
  }

  lines.push('');
  return lines.join('\n');
}

function escapeCell(str) {
  return String(str || '').replace(/\|/g, '｜').replace(/\r?\n/g, ' ');
}
