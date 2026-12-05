export async function compressImageForThumbnail(file, size = 320, quality = 0.72) {
  const img = await loadFileAsImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const minSide = Math.min(img.width, img.height);
  const sx = (img.width - minSide) / 2;
  const sy = (img.height - minSide) / 2;
  ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

  return canvas.toDataURL('image/jpeg', quality);
}

export async function resizeImageForAI(file, maxDim = 1024, quality = 0.8) {
  const img = await loadFileAsImage(file);
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = dataUrl.split(',')[1];
  return { base64, mimeType: 'image/jpeg' };
}

function loadFileAsImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function extractJsonFromGeminiResponse(data) {
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) {
    throw new Error('Gemini 未回傳有效內容');
  }
  const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  return JSON.parse(cleaned);
}

export async function testGeminiConnection({ apiKey, model = 'gemini-3.5-flash-lite' }) {
  if (!apiKey) throw new Error('請先輸入 Gemini API Key');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: 'Reply with exact word OK' }] }],
      generationConfig: { maxOutputTokens: 128 }
    })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `HTTP ${res.status}`);
  }
  return true;
}

export async function analyzeMealWithGemini({
  apiKey,
  model = 'gemini-3.5-flash-lite',
  imageBase64 = null,
  mimeType = 'image/jpeg',
  textHint = '',
  defaultMealType = '晚餐'
}) {
  if (!apiKey) {
    throw new Error('尚未設定 Gemini API Key，請先點右上角齒輪設定（或改用下方手動輸入）');
  }

  const systemPrompt = [
    '你是台灣專業運動營養師，請根據食物照片與文字說明，以台灣常見外食／自煮份量與比例尺（不鏽鋼筷 22-23cm、鐵湯匙寬 4-4.5cm）估算「標準 1 人份、一般烹調油量、醬汁半沾」的中性基準營養數值（使用者後續會在介面上微調油量、醬汁與份量倍率）。',
    `預設餐別參考：${defaultMealType}（若照片明顯為早餐/飲料/正餐請自動判斷）。`,
    '另外請判斷餐點中是否含有飲料或湯品（扣掉冰塊後的實際液體 ml 數），並依以下 4 段補水係數回傳：',
    '- 1.0：白開水、無糖豆漿、鮮奶、乳清蛋白飲、運動飲料',
    '- 0.8：無糖茶、美式/黑咖啡、無糖拿鐵、自煮少鹽清湯',
    '- 0.6：含糖茶飲/手搖/果汁、外食一般鹹湯/湯麵湯底',
    '- 0.0：無飲品湯品（固體食物）、或酒精飲品/重油麻辣湯/濃稠勾芡湯/滷汁',
    '請務必回傳純 JSON 物件，欄位如下：',
    '{ "title": "繁體中文菜名組合(簡潔精準)", "mealType": "早餐|早午餐|午餐|點心|晚餐", "source": "外食|自煮", "kcal": 整數, "kcalMin": 整數, "kcalMax": 整數, "p": 蛋白質克數整數, "c": 碳水克數整數, "f": 脂肪克數整數, "fiber": 膳食纖維克數整數, "liquidMl": 實際飲品或湯汁ml整數(無則0), "hydrationFactor": 1.0或0.8或0.6或0 }'
  ].join('\n');

  const parts = [];
  if (imageBase64) {
    parts.push({ inline_data: { mime_type: mimeType, data: imageBase64 } });
  }
  parts.push({
    text: textHint
      ? `請分析這份餐點並估算營養素與補水折算。使用者補充說明：${textHint}`
      : '請分析這張餐點照片中的全部食物、湯品與飲料，估算中性基準營養素與補水折算。'
  });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ parts }],
      generationConfig: {
        response_mime_type: 'application/json',
        temperature: 0.2
      }
    })
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini API 錯誤 (${res.status})`);
  }

  const data = await res.json();
  const parsed = extractJsonFromGeminiResponse(data);
  const liquidMl = Math.max(0, Math.round(Number(parsed.liquidMl) || 0));
  const rawFactor = Number(parsed.hydrationFactor);
  const hydrationFactor = [1, 0.8, 0.6, 0].includes(rawFactor)
    ? rawFactor
    : (liquidMl > 0 ? 0.8 : 0);

  return {
    title: String(parsed.title || textHint || 'AI 辨識餐點'),
    mealType: ['早餐', '早午餐', '午餐', '點心', '晚餐'].includes(parsed.mealType)
      ? parsed.mealType
      : defaultMealType,
    source: parsed.source === '自煮' ? '自煮' : '外食',
    kcal: Math.max(0, Math.round(Number(parsed.kcal) || 0)),
    kcalMin: Math.max(0, Math.round(Number(parsed.kcalMin) || Number(parsed.kcal) * 0.9 || 0)),
    kcalMax: Math.max(0, Math.round(Number(parsed.kcalMax) || Number(parsed.kcal) * 1.1 || 0)),
    p: Math.max(0, Math.round(Number(parsed.p) || 0)),
    c: Math.max(0, Math.round(Number(parsed.c) || 0)),
    f: Math.max(0, Math.round(Number(parsed.f) || 0)),
    fiber: Math.max(0, Math.round(Number(parsed.fiber) || 0)),
    liquidMl,
    hydrationFactor: liquidMl > 0 ? hydrationFactor : 0
  };
}

export async function generateRescueMealsWithGemini({
  apiKey,
  model = 'gemini-3.5-flash-lite',
  rem,
  sourceType = 'home',
  userHint = ''
}) {
  if (!apiKey) {
    throw new Error('尚未設定 Gemini API Key');
  }

  const kitchenContext = sourceType === 'home'
    ? '家中設備：瓦斯爐2口、微波爐(700-800W)、6人份電鍋、氣炸鍋。現有調味料：鹽、冰島火山鹽、糖、醬油、味醂、胡椒、咖哩粉、紅椒粉、味噌、米酒、沙拉油/鵝油/辣椒油。原則：1～2道菜平行多工、15分鐘內完成、盡量少油高蛋白。'
    : '情境：台灣常見外食、7-11/全家超商、健康餐盒、鹽水雞、潛艇堡、清湯滷味或熱湯麵店。原則：控油高蛋白、好購買。';

  const prompt = [
    `目前今日營養剩餘扣打：熱量約 ${rem.kcal} kcal、蛋白質還缺 ${rem.p} g、碳水還缺 ${rem.c} g、脂肪剩餘額度僅 ${rem.f} g、膳食纖維還缺 ${rem.fiber} g。`,
    kitchenContext,
    userHint ? `使用者指定條件／手邊食材：${userHint}` : '',
    '請設計 2 套具體可執行的救援餐單組合（需嚴格控制脂肪不爆表，優先補齊蛋白質與所需碳水/纖維）。',
    '回傳純 JSON 陣列（長度 2），每個元素格式：',
    '{ "title": "具體菜色與份量", "badge": "簡短特色標籤(如 15分鐘平行多工)", "prepNote": "一句話作法或避雷點餐提醒", "kcal": 整數, "p": 整數, "c": 整數, "f": 整數, "fiber": 整數 }'
  ].filter(Boolean).join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        response_mime_type: 'application/json',
        temperature: 0.4
      }
    })
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini API 錯誤 (${res.status})`);
  }

  const data = await res.json();
  const list = extractJsonFromGeminiResponse(data);
  if (!Array.isArray(list)) {
    throw new Error('AI 推薦格式非陣列');
  }
  return list.slice(0, 3).map((item, idx) => ({
    id: `ai-rescue-${Date.now()}-${idx}`,
    title: String(item.title || 'AI 客製救援餐'),
    badge: String(item.badge || 'AI 客製推薦'),
    prepNote: String(item.prepNote || ''),
    source: sourceType === 'home' ? '自煮' : '外食',
    kcal: Math.max(0, Math.round(Number(item.kcal) || 0)),
    p: Math.max(0, Math.round(Number(item.p) || 0)),
    c: Math.max(0, Math.round(Number(item.c) || 0)),
    f: Math.max(0, Math.round(Number(item.f) || 0)),
    fiber: Math.max(0, Math.round(Number(item.fiber) || 0)),
    liquidMl: 0,
    hydrationFactor: 0,
    waterEqMl: 0,
    isAI: true
  }));
}
