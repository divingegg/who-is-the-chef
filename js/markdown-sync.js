import { buildTierConfigs, inferMealWaterEq, sumDayMacros } from './constants.js';

export function generateMonthlyMarkdown(yearMonth, monthData, customTargets = null) {
  const tierConfigs = buildTierConfigs(customTargets);
  const pTarget = tierConfigs.B.p;
  const fTarget = tierConfigs.B.f;
  const fMax = tierConfigs.B.fMax;
  const fWarn = tierConfigs.B.fWarn;
  const fiberTarget = tierConfigs.B.fiber;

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
  lines.push(`- **蛋白質**：**≥ ${pTarget} g** ｜ **脂肪**：**${Math.max(0, fTarget - 5)}～${fMax} g** ｜ **膳食纖維**：**≥ ${fiberTarget} g**`);
  lines.push(`- **熱量／碳水依活動分級**：**休息日** \`${tierConfigs.A.kcalRange} kcal / ${tierConfigs.A.cRange}g\` ｜ **標準訓練日** \`${tierConfigs.B.kcalRange} kcal / ${tierConfigs.B.cRange}g\` ｜ **高強度連戰日** \`${tierConfigs.C.kcalRange} kcal / ${tierConfigs.C.cRange}g\``);
  lines.push('- **補水係數**：白開水/無糖豆漿/乳清 `1.0x` ｜ 無糖茶/黑咖啡/少鹽清湯 `0.8x` ｜ 含糖茶/外食鹹湯 `0.6x` ｜ 酒精/重油濃湯 `0.0x`');
  lines.push('- **記錄說明**：表中單一數值採估算區間之中間值，熱量欄附註估算區間供參考（由「大廚是誰 PWA」同步）。');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 月度每日總結一覽表');
  lines.push('');
  lines.push(`| 日期 | 當日活動／運動 | 總熱量 (kcal) | 碳水 (g) | 蛋白質 (g) | 脂肪 (g) | 纖維 (g) | 有效飲水 (ml) | 蛋白質達標 (≥${pTarget}g) | 當日重點摘要 |`);
  lines.push('| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');

  const weekNames = ['日', '一', '二', '三', '四', '五', '六'];
  for (const dateStr of sortedDates) {
    const day = daysMap[dateStr];
    const [yy, mm, dd] = dateStr.split('-').map(Number);
    const dow = weekNames[new Date(yy, mm - 1, dd).getDay()];
    const tierKey = day.tier || 'B';
    const tierCfg = tierConfigs[tierKey] || tierConfigs.B;
    const totals = sumDayMacros(day);
    const activity = day.activityNote
      ? `【${tierKey}級】${day.activityNote}`
      : `【${tierCfg.badge}】`;

    const pGap = pTarget - totals.p;
    const pStatus = pGap <= 0
      ? `✅ 達標 (${totals.p}g)`
      : `進行中 (尚差 ${pGap}g)`;

    const summaryNotes = [];
    if (totals.f > fMax) summaryNotes.push(`脂肪偏高 (${totals.f}g)`);
    else if (totals.f >= fWarn) summaryNotes.push(`脂肪接近上限 (${totals.f}/${fTarget}g)`);
    if (totals.fiber < fiberTarget) summaryNotes.push(`纖維尚缺 ${fiberTarget - totals.fiber}g`);
    if (totals.totalWaterMl >= tierCfg.water) summaryNotes.push(`補水達標 (${totals.totalWaterMl}ml)`);
    else if (totals.totalWaterMl > 0) summaryNotes.push(`補水 ${totals.totalWaterMl}/${tierCfg.water}ml`);
    const summaryText = summaryNotes.length ? summaryNotes.join('；') : '營養節奏平穩';

    lines.push(
      `| ${dateStr} (${dow}) | ${escapeCell(activity)} | ${totals.kcal.toLocaleString()} | ${totals.c} | ${totals.p} | ${totals.f} | ${totals.fiber} | ${totals.totalWaterMl.toLocaleString()} / ${tierCfg.water.toLocaleString()} *(純水${totals.plainWaterMl}+餐飲${totals.mealWaterMl})* | ${pStatus} | ${escapeCell(summaryText)} |`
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
    const tierCfg = tierConfigs[tierKey] || tierConfigs.B;
    const totals = sumDayMacros(day);

    lines.push('');
    lines.push(`### ${dateStr}（${dow}）｜ ${tierCfg.badge}`);
    if (day.activityNote) {
      lines.push(`> 活動行程：${day.activityNote}`);
    }
    lines.push('');
    lines.push('| 餐別 | 餐點內容（外食／自煮） | 熱量 (kcal) | 碳水 (g) | 蛋白質 (g) | 脂肪 (g) | 纖維 (g) | 折算補水 (ml) | 重點備註 |');
    lines.push('| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');

    const meals = day.meals || [];
    if (meals.length === 0) {
      lines.push('| *(尚無餐點)* | - | 0 | 0 | 0 | 0 | 0 | 0 | - |');
    } else {
      for (const m of meals) {
        const kcalDisplay = m.kcalRange ? `${m.kcal.toLocaleString()} (${m.kcalRange})` : `${m.kcal.toLocaleString()}`;
        const content = `【${m.source || '外食'}】${m.title}`;
        const weq = inferMealWaterEq(m);
        lines.push(
          `| ${escapeCell(m.mealType || '餐點')} | ${escapeCell(content)} | ${kcalDisplay} | ${m.c} | ${m.p} | ${m.f} | ${m.fiber} | ${weq > 0 ? `+${weq}` : '0'} | ${escapeCell(m.note || '-')} |`
        );
      }
    }

    const pRem = Math.max(0, pTarget - totals.p);
    const cRem = Math.max(0, tierCfg.c - totals.c);
    const fRem = fTarget - totals.f;
    const fibRem = Math.max(0, fiberTarget - totals.fiber);
    const tailNote = `蛋白尚缺 ${pRem}g、碳水尚缺 ${cRem}g、纖維缺 ${fibRem}g、脂肪${fRem >= 0 ? `剩 ${fRem}g` : `超標 ${Math.abs(fRem)}g`}、純水 ${totals.plainWaterMl} + 餐飲折算 ${totals.mealWaterMl}ml`;

    lines.push(
      `| **當日累計 / ${tierKey}級目標** | **進度追蹤** | **${totals.kcal.toLocaleString()}** / ${tierCfg.kcalRange} | **${totals.c}** / ${tierCfg.cRange} | **${totals.p}** / ≥${pTarget} | **${totals.f}** / ${tierCfg.fRange} | **${totals.fiber}** / ≥${fiberTarget} | **${totals.totalWaterMl.toLocaleString()}** / ${tierCfg.water.toLocaleString()} | ${tailNote} |`
    );
  }

  lines.push('');
  return lines.join('\n');
}

function escapeCell(str) {
  return String(str || '').replace(/\|/g, '｜').replace(/\r?\n/g, ' ');
}
