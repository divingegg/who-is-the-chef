# Google Stitch 產品需求摘要（Brief）｜大廚是誰：運動營養戰情室 PWA

> **文件用途**：本文件為「**AGY 定需求（Brief）→ Google Stitch 洗視覺（DESIGN.md + HTML/Tailwind）→ 回 AGY 接邏輯**」流程之 **Phase 1 交棒規格書**。  
> **基準來源**：[營養目標與常用基準.md](./營養目標與常用基準.md) ｜ [廚房基準.md](./廚房基準.md) ｜ [飲食紀錄_2026-12.md](./飲食紀錄_2026-12.md)

---

## 1. 專案定位與技術藍圖（Phase 1 定案摘要）

- **產品名稱**：**大廚是誰｜運動營養戰情室（PWA 行動版）**
- **目標使用者與痛點**：
  - 37 歲男性排球右手主攻手（167 cm / 64 kg，BMI 22.9，基礎代謝 BMR 約 1,504 kcal），目標為「男網垂直跳 +10 cm」、增肌與控脂，同時支援右肩後側關節囊與左膝膕肌修復。
  - **核心痛點**：外食或練完球後，需等回家開電腦才能傳照片請 AGY 估算營養並寫入紀錄；缺少可單手在手機查看「今日 A/B/C 動態營養缺口」與「下一餐怎麼救」的互動試算工具。
- **載體與介面規範**：
  - **Mobile-first PWA（390×844 手機視窗）**：可透過手機瀏覽器「加入主畫面」變為獨立全螢幕 App，直接呼喚手機相機拍照／選取相簿。
  - **100% 沿用 Google Stitch 匯出之 HTML / Tailwind CSS 與 `DESIGN.md`**，不在 Phase 3 重新從零重畫。
- **Phase 3 系統架構預留（回 AGY 串接）**：
  1. **前端 PWA**：純前端單頁應用（HTML/React + Tailwind CSS），可免費託管於 GitHub Pages（HTTPS 支援相機與 PWA 安裝）。
  2. **瀏覽器端圖片壓縮**：拍照或選圖後於手機端自動壓縮為 **50–80 KB 輕量縮圖（WebP / JPEG）**，兼顧美食照片牆質感與 GitHub 空間控管。
  3. **AI 營養估算**：由前端直接呼叫 **Gemini API**（API Key 僅存於使用者手機 `localStorage`），自動帶入個人生理基準、A/B/C 日型與餐具比例尺進行餐點辨識與巨量營養素估算。
  4. **GitHub 私有庫直連雙向同步**：透過 GitHub Personal Access Token（僅存於手機本機）將每餐結構化紀錄、壓縮縮圖與當月 `飲食紀錄_YYYY-MM.md` 寫回私有儲存庫；回到電腦後 `git pull` 即可由 AGY 無縫接手分析。
  5. **跨專案安全邊界**：本系統完全唯讀參考 `..\運動教練` 的課表狀態，**嚴禁修改或寫入運動教練資料夾內任何檔案**。

---

## 2. 資訊架構與 5 大核心畫面規格（Screens & Components）

採用 **4 分頁底部導覽列 ＋ 右上角同步狀態與設定** 的單手好操作結構：

| 位置 | 名稱 | 核心任務 |
| :--- | :--- | :--- |
| **Tab 1** | **今日戰況 (Today)** | 一屏看懂 A/B/C 日型目標、熱量圓環、P/C/F/纖維進度、飲水計數、1 秒快加與今日照片時間軸 |
| **Tab 2（中央強調鈕）** | **➕ 拍照快記 (AI Snap)** | 開啟相機／相簿、輸入一句話備註與外食條件 Chips、AI 估算預覽與份量微調、確認寫入同步 |
| **Tab 3** | **補救模擬室 (Simulator)** | 剩餘額度紅綠燈診斷、氣炸鍋/微波爐零油自煮 vs. 外食超商推薦卡、Ghost 預覽圓環＋拉桿試算 |
| **Tab 4** | **月曆趨勢 (Calendar)** | 本月蛋白質 ≥96g 連勝天數、週平均達成率、月曆達標熱力圖、點日展開當日縮圖回顧 |
| **右上角全域控制** | **同步燈號 ＋ 設定抽屜** | 顯示雲端同步狀態（綠/黃/紅燈），點擊開啟 Gemini Key、GitHub Token、Repo 與快捷品項設定 |

### 範例基準資料（供 Stitch 畫面填入真實感數據）
- **日期**：`2026-12-05 (六)` ｜ **日型**：`C級・高強度球賽／連戰／登山`（下午 14:30–17:30 藍鵲男網排球，隔日早 06:00 劍龍稜）
- **三段動態目標基準**（蛋白質固定 `≥ 96 g`，理想 `100–120 g`；脂肪控油 `55–65 g`；膳食纖維 `≥ 25 g`）：
  - **A. 休息／輕恢復日**：`1,950–2,050 kcal` ｜ 碳水 `200–230 g` ｜ 飲水 `2,200 ml`
  - **B. 標準訓練日**：`2,150–2,300 kcal` ｜ 碳水 `250–280 g` ｜ 飲水 `2,500 ml`
  - **C. 高強度連戰／登山日**：`2,400–2,700+ kcal` ｜ 碳水 `300–350+ g` ｜ 飲水 `3,000 ml+`
- **當日已紀錄餐點（早午餐・外食）**：
  - 項目：`酥皮豆芽蛋餅(加辣)、肉燥荷包蛋蘿蔔糕(2片)、有糖紅茶(1杯)`
  - 數值：`1,050 kcal (965–1,180)` ｜ 碳水 `114 g` ｜ 蛋白質 `29 g` ｜ 脂肪 `53 g` ｜ 纖維 `2 g`
  - 標籤：`#外食` `#一人獨享` `#滷汁沾9成`
  - 診斷狀態：碳水剛好供下午男網燃燒，但**脂肪已達 53/60g（逾 8 成）**，蛋白質尚缺 `67 g+`、碳水尚缺 `180–210 g`（需備戰明早劍龍稜）、纖維缺 `23 g`。

---

### Screen 1：今日戰況總覽（Today Dashboard）
1. **頂部列 (Top Header)**：左側顯示日期與星期（`12/05 週六`）及「C級・連戰備賽」徽章；右側為 **雲端同步狀態燈**（`● 已同步`）與齒輪設定鈕。
2. **A / B / C 日型切換膠囊 (Segmented Control)**：三個高對比選項：`A 休息` / `B 重訓` / `C 連戰`，點擊即時重算熱量、碳水與飲水目標上限。
3. **主戰情儀表板卡片 (Hero Macro Card)**：
   - 左側或上方：**熱量進度圓環**（顯示 `1,050 / 2,500 kcal`，剩餘 `1,450 kcal`）。
   - 右側或下方：**4 大營養素水平進度條**：
     - **蛋白質 P**：`29 / 96 g`（標註「尚缺 67g・必達標線」）
     - **碳水 C**：`114 / 315 g`（標註「尚缺 201g・供球賽與登山肝醣」）
     - **脂肪 F**：`53 / 60 g`（⚠️ **超過 85% 自動轉琥珀橘／珊瑚紅警戒條**，提示「僅剩 7g」）
     - **纖維**：`2 / 25 g`
4. **飲水與電解質快按卡 (Hydration Bar)**：顯示 `1,200 / 3,000 ml`（隨 A/B/C 日型自動切換目標），提供 `+300ml`、`+500ml` 與 `⚡ +電解質` 三顆拇指好按的圓角按鈕。
5. **常吃高蛋白 1 秒快加列 (Quick-Add Strip)**：橫向可滑動膠囊按鈕，含 `🥛 無糖豆漿 400ml`、`💪 乳清蛋白 1匙`、`🍗 超商雞胸肉`、`🍚 白飯 1碗`、`🥚 水煮蛋 2顆`（支援單手一秒入帳）。
6. **今日餐點時間軸 (Today's Meal Timeline)**：每筆為一張橫向卡片，左側為 **正方形 1:1 餐點縮圖**（約 64×64px 圓角），中間顯示餐別（早午餐）、品項名稱與標籤（`外食`、`一人獨享`），右側顯示 `1,050 kcal` 與 `P29 / C114 / F53` 膠囊徽章，支援點擊編輯或刪除。

### Screen 2：AI 拍照與快記帳（AI Snap & Log）
1. **影像擷取區 (Photo Capture Zone)**：大面積圓角虛線／實景取景框，支援 `📷 直接拍照` 與 `🖼️ 從相簿選圖`（亦可不傳圖直接純文字輸入）。
2. **補充備註與外食條件 Chips**：
   - 文字輸入框：`例如：酥皮蛋餅加辣，滷汁沾九成，自己吃完`
   - 快速標籤 Chips（點選即附帶進 AI Prompt）：`外食` / `自煮`、`一人獨享` / `與人分食`、`醬汁全吃` / `醬汁半沾` / `過水瀝油`、`加購飲料`。
3. **AI 估算結果與微調卡片 (AI Preview Card)**：
   - 顯示辨識出的拆解項目清單、估算總熱量區間（如 `965–1,180 kcal`，預設採中間值 `1,050`）與 P/C/F/纖維數值。
   - **份量倍率滑桿 (`0.5x` ～ `1.5x`)**：拉動時所有營養素即時等比縮放，亦支援點擊數字直接手動修改。
   - **餐別選擇器**：`早餐` / `早午餐` / `午餐` / `點心` / `晚餐`。
4. **主操作按鈕**：全寬高對比按鈕 `✨ 確認寫入今日紀錄並同步`。

### Screen 3：補救模擬室（Rescue & Macro Simulator）
1. **今日剩餘額度紅綠燈診斷卡 (Remaining Budget Banner)**：
   - 依今日戰況自動生成一句話戰術提示，例如：`「今日脂肪僅剩 7g！晚餐請嚴格控油，全力補齊 67g 蛋白質與 200g 碳水備戰明早劍龍稜。」`
2. **Ghost 預覽進度區 (Live Simulator Preview)**：
   - 在頁面頂部固定顯示目前 **熱量 / P / C / F / 纖維** 的實線進度，當使用者點選下方推薦餐點或拉動試算滑桿時，以 **半透明虛線／發光延長段（Ghost Preview）** 即時顯示「吃完這餐後的總達標率」。
3. **雙情境救援推薦分頁 (Segmented Switch)**：
   - `🏠 氣炸鍋＋微波爐（零油自煮）`：結合 [廚房基準.md](./廚房基準.md) 現有器材與調味料（例如：`氣炸紅椒粉蒜香雞胸 200g + 微波燙青江菜雙份 + 白飯兩碗`、`電鍋味噌豆腐鯛魚湯 + 蒸蛋 + 地瓜`），每張卡標明預估烹調時間（`15 分鐘平行多工`）與精準 P/C/F 增量。
   - `🏪 外食／超商救援`：例如 `7-11 雙雞胸 + 御飯糰×2 + 無糖豆漿 + 生菜沙拉(和風醬減半)`。
   - 每張卡均附 `👁️ 預覽試算` 與 `➕ 直接記為今日晚餐` 兩顆按鈕。
4. **自由拉桿試算區 (Custom Macro Sliders)**：4 條可拖曳滑桿（蛋白質 `0–80g`、碳水 `0–250g`、脂肪 `0–40g`、纖維 `0–25g`），讓使用者邊拉邊玩「配出完美達標圓環」。

### Screen 4：月曆達標熱力圖與趨勢（Calendar & Streaks）
1. **連勝與達標摘要卡 (Streak Hero Cards)**：
   - `🔥 蛋白質 ≥96g 連勝：X 天`
   - `🛡️ 控油達標率（≤65g）：X / Y 天`
   - `⚡ 本週平均熱量達成率`
2. **月曆熱力圖 (Monthly Heatmap)**：
   - 每日方格依狀態著色：**翠綠**（蛋白質達標且脂肪未超標）、**琥珀橘**（微幅偏離或蛋白質差一點）、**珊瑚紅**（脂肪爆表或嚴重缺蛋白）、**淺灰**（未紀錄）。
   - 方格角落以小圓點或文字標記當日訓練類型（`A` / `B` / `C`）。
3. **單日明細抽屜 (Day Detail Panel)**：點擊月曆任一天，下方展開當日總結與縮小版餐點照片時間軸，方便回顧過去飲食。

### Screen 5：設定與 GitHub 同步抽屜（Settings & Sync Modal）
- **API 與同步設定（僅存於本機 `localStorage`）**：
  - `Gemini API Key`（密碼遮罩輸入框）
  - `GitHub Personal Access Token`（密碼遮罩輸入框）
  - `GitHub Repository`（例如 `username/chef-diet-data`）與同步分支名稱
  - `測試連線` 與 `立即手動同步 Markdown` 按鈕＋最近一次同步時間戳記
- **常用基準與快捷管理**：顯示目前身體數值（64 kg / ≥96g P）、編輯 1 秒快加膠囊的預設品項、匯出本月 JSON / Markdown 備份按鈕。

---

## 3. 容易漏掉的關鍵邊界狀態（Edge States Checklist）

在 Google Stitch 產出設計與 Phase 3 實作時，以下 6 種狀態必須明確設計視覺與互動回饋：

1. **空白狀態（Empty State — 當日 0 紀錄）**：
   - 圓環歸零不顯空洞，中央提示「今天還沒開吃！先確認今日為 A / B / C 哪一種運動日型」，並提供兩顆引導按鈕：`📷 拍第一餐` 與 `⚡ 從常用補給快加`。
2. **AI 影像分析載入態（Analyzing Skeleton / Scanning）**：
   - 按下分析後的 3–5 秒等待期，照片縮圖上方覆蓋掃描光束／脈衝骨架屏，顯示「AI 正在辨識份量與烹調用油⋯⋯」並提供取消鈕，防止使用者重複點擊送出多次 API 請求。
3. **脂肪瀕臨爆表／超標警戒態（Fat Cap Warning）**：
   - 當脂肪 `> 50 g`（>80%）轉琥珀橘、`> 65 g` 轉珊瑚紅並出現警告徽章；同時在首頁進度條下方浮現一條柔和警示條：`「脂肪額度接近上限，點此看零油氣炸鍋補救方案 →」`（一鍵跳轉 Tab 3）。
4. **離線／球場弱網暫存態（Offline Pending Sync）**：
   - 登山或地下室球場無網路時，文字／快加／照片仍可先存入手機本機佇列；頂部同步燈轉為 **黃燈 `待同步 (1)`**，待偵測到連網後自動補送 GitHub 轉回綠燈。
5. **AI 辨識失敗／API 限流備援態（Fallback Error State）**：
   - 若網路逾時或 API Key 無效，跳出清楚友善提示（不丟失使用者剛拍的照片與輸入文字），提供 `🔄 重試一次` 或 `✏️ 改為手動輸入熱量與 P/C/F` 切換鈕。
6. **首次使用未設定金鑰態（First-Run Onboarding Banner）**：
   - 新裝置首次開啟時，首頁仍可正常點擊試玩預設範例或拉動模擬器，僅在按下「AI 拍照分析」或「雲端同步」時溫和引導進入設定抽屜貼上 Gemini Key 與 GitHub Token（附一步步取得說明）。

---

## 4. Google Stitch 即貼即用提示詞（3 種視覺方向）

> **操作小提示**：打開 [Google Stitch](https://stitch.withgoogle.com/) → 建立新專案 → 畫布選擇 **Mobile（行動裝置）** → 先分別開 3 個畫布（或依序測試）貼入以下 3 組提示詞，快速洗出 3 種截然不同的設計方向！  
> **技巧說明**：提示詞以結構化英文描述版面與元件規格，同時明確要求所有介面文案使用 **繁體中文（Traditional Chinese）**，能讓 Stitch 的版面結構最精準且中文字體排版最乾淨。

### 風格方向 1：Dark Athletic Pro（暗黑運動競技風 — Whoop / Apple Fitness 高對比能量感）

```text
Design a sleek, high-contrast mobile PWA dashboard (390x844 viewport) for an athlete's daily nutrition & sports performance tracker named "大廚是誰". All visible UI text MUST be in Traditional Chinese (繁體中文).

Aesthetic & Color Palette:
- Deep obsidian dark background (#0B0F14), elevated charcoal cards (#151B24) with subtle 1px borders (#232D3B).
- Energetic electric lime (#B4F82A) for protein & primary goals, electric cyan (#22D3EE) for carbs/hydration, amber-orange (#F59E0B) to coral-red (#FB7185) for fat-limit warnings.
- Crisp tabular numerals for macro stats, athletic telemetry vibe inspired by WHOOP and Apple Fitness.

Create 4 mobile screens side-by-side sharing the exact same design system and a persistent 4-tab bottom navigation bar (Tabs: "今日戰況", center elevated "+ 拍照快記" pill button, "補救模擬", "月曆趨勢"):

Screen 1: 今日戰況 (Today Dashboard)
- Top header: "12/05 週六" + badge "C級・連戰備賽", right side has green sync dot "已同步" and gear icon.
- 3-way segmented pill switcher: "A 休息" | "B 重訓" | "C 連戰" (active).
- Hero telemetry card: Left circular progress ring showing "1,050 / 2,500 kcal" ("剩餘 1,450"). Right 4 sleek progress bars: 蛋白質 "29 / 96 g (缺 67g)", 碳水 "114 / 315 g", 脂肪 "53 / 60 g" (highlighted in amber warning color with "僅剩 7g" badge), 膳食纖維 "2 / 25 g".
- Hydration strip card: "飲水 1,200 / 3,000 ml" with 3 tactile buttons: "+300ml", "+500ml", "⚡ 電解質".
- Horizontal scrollable quick-add protein chips: "🥛 無糖豆漿", "💪 乳清蛋白", "🍗 雞胸肉", "🍚 白飯1碗", "🥚 水煮蛋".
- Meal timeline card: Square 64x64 rounded food thumbnail on left, "早午餐 · 外食 · 一人獨享", title "酥皮豆芽蛋餅、肉燥蘿蔔糕、紅茶", macro pills "1,050 kcal | P29 C114 F53".

Screen 2: 補救模擬室 (Rescue & Macro Simulator)
- Top tactical alert card: "⚠️ 脂肪僅剩 7g｜晚餐需低脂高蛋白並超補碳水備戰明早登山".
- Sticky Ghost-Preview progress summary showing current progress (solid bar) + simulated meal addition (translucent glowing dashed extension).
- Segmented switch: "🏠 氣炸鍋・微波爐零油自煮" (active) vs "🏪 外食・超商救援".
- 2 compact recipe cards: e.g., "氣炸蒜香雞胸 200g + 微波燙青江菜 + 白飯2碗" ("15分鐘平行出菜", "+P52g +C120g +F4g") with "👁️ 預覽" and "➕ 加入晚餐" buttons.
- Bottom interactive manual sliders for Protein, Carbs, Fat, Fiber so the user can play with numbers.

Screen 3: AI 拍照快記 (AI Snap & Log)
- Clean camera/upload dropzone with food photo preview + scanning badge.
- Quick context filter chips: "外食" (active), "自煮", "一人獨享" (active), "分食", "醬汁半沾".
- Text note input: "酥皮蛋餅加辣，滷汁沾九成".
- AI nutrition breakdown preview card with a "份量倍率 0.5x — 1.0x — 1.5x" slider and editable macro pills.
- Full-width bright lime primary CTA button: "✨ 確認寫入並同步".

Screen 4: 月曆趨勢 (Calendar & Streaks)
- 2 top KPI cards: "🔥 蛋白質達標連勝: 6 天" and "🛡️ 控油達成率: 82%".
- Monthly calendar heatmap grid (Dec 2026) with emerald green, amber, and coral status squares plus tiny A/B/C training dot indicators.
- Selected day breakdown card at bottom showing mini food thumbnail and daily totals.
```

---

### 風格方向 2：Warm Culinary Journal（溫潤料理日誌風 — 暖燕麥白底＋鼠尾草綠＋美食雜誌質感）

```text
Design a warm, editorial mobile PWA app (390x844 viewport) for a personal sports nutrition & home-cooking log named "大廚是誰". All visible UI text MUST be in Traditional Chinese (繁體中文).

Aesthetic & Color Palette:
- Warm oat-cream canvas (#FAF7F2), crisp white cards (#FFFFFF) with soft warm shadows and subtle sand borders (#EAE3D9).
- Deep forest sage green (#2E6F5E) for primary actions & protein targets, terracotta/tangerine (#E06D3B) for energy/fat alerts, soft sky teal (#3B82A6) for hydration.
- Friendly, refined typography mixing clean sans-serif with warm editorial headings, making food photography look delicious and inviting.

Create 4 mobile screens side-by-side sharing the exact same design system and a clean 4-tab bottom navigation bar ("今日戰況", floating green "+ 拍照快記", "補救模擬", "月曆趨勢"):

Screen 1: 今日戰況 (Today Dashboard)
- Top header: "12月5日 星期六" + pill tag "C級・連戰與登山備賽", right side "● 已同步" green badge and settings icon.
- Tactile pill tabs: "A 休息日" | "B 重訓日" | "C 連戰日" (selected in forest green).
- Soft white nutrition summary card: Circular ring "1,050 / 2,500 kcal" paired with 4 clean macro bars: 蛋白質 "29 / 96 g", 碳水 "114 / 315 g", 脂肪 "53 / 60 g" (soft terracotta warning bar + "脂肪快滿囉" tag), 膳食纖維 "2 / 25 g".
- Hydration widget: Water droplet progress "1,200 / 3,000 ml" with quick-tap buttons "+300ml", "+500ml", "⚡ 電解質".
- 1-Tap Quick-Add bar: Pill chips with icons ("無糖豆漿", "乳清蛋白", "雞胸肉", "白飯1碗", "水煮蛋").
- Today's Meal Photo Feed: Card with appetizing square meal photo, "早午餐 · 外食", "酥皮豆芽蛋餅、肉燥蘿蔔糕、有糖紅茶", clean macro summary "1,050 kcal · P29g · C114g · F53g".

Screen 2: 補救模擬室 (Rescue & Macro Simulator)
- Top warm advisory banner: "今日脂肪只剩 7g！晚餐推薦零油氣炸鍋自煮，同時補齊 67g 蛋白與 200g 碳水".
- Interactive Ghost-Preview bar card showing current totals vs. simulated dinner overlay in striped translucent sage green.
- Toggle pills: "🏠 氣炸鍋・微波爐自煮" (active) vs "🏪 超商・外食組合".
- Recipe cards with prep-time badges ("15分鐘雙器材同步"): e.g. "紅椒粉氣炸雞胸 + 微波蒜香青江菜 + 白飯2碗" (+P52g +C120g +F4g) with "試算看看" & "採用這餐" buttons.
- Interactive macro adjustment sliders below for live ring simulation.

Screen 3: AI 拍照快記 (AI Snap & Log)
- Rounded camera viewfinder / uploaded meal photo preview card.
- Context tag chips ("外食", "自煮", "一人獨享", "醬汁全沾", "醬汁九成") and one-line note box.
- AI estimated breakdown card with portion multiplier slider ("0.5x ~ 1.5x") and tap-to-edit macro chips.
- Bottom full-width forest green CTA: "確認寫入今日紀錄".

Screen 4: 月曆趨勢 (Calendar & Streaks)
- Streak highlight banner: "🔥 蛋白質達標連勝 6 天" + "本月控油率 82%".
- Clean monthly calendar grid with color-coded rounded squares (sage green = balanced, amber = close, coral = fat over) and tiny A/B/C dots.
- Bottom expandable day review card showing meal photo thumbnail and summary.
```

---

### 風格方向 3：Crisp Modern Bento（現代高對比 Bento 模組卡片風 — 俐落幾何框線＋高辨識度儀表板）

```text
Design a crisp, high-legibility light-mode Bento-grid mobile PWA (390x844 viewport) for an athlete's nutrition cockpit named "大廚是誰". All visible UI text MUST be in Traditional Chinese (繁體中文).

Aesthetic & Color Palette:
- Cool alabaster background (#F3F5F8), sharp pure white Bento tiles (#FFFFFF) with crisp 1.5px neutral borders (#E2E8F0) and minimal border radius (16px).
- Bold cobalt blue (#2563EB) primary accent, vibrant emerald (#10B981) for protein & sync OK, vivid amber (#F59E0B) / crimson (#EF4444) for fat-cap warning.
- Swiss-style structured layout, ultra-clear data hierarchy, generous whitespace, and prominent monospace/tabular numbers.

Create 4 mobile screens side-by-side sharing the exact same design system and a sticky 4-tab bottom bar ("今日戰況", "+ 拍照快記", "補救模擬", "月曆趨勢"):

Screen 1: 今日戰況 (Today Dashboard)
- Compact top bar: "2026.12.05 (六)" | badge "C級連戰" | green pill "GitHub 已同步" + settings icon.
- Full-width 3-segment switcher: "A 休息 (1950)" | "B 訓練 (2200)" | "C 連戰 (2550)" (active).
- Bento Grid Section:
  - Left tile: Calorie gauge "1,050 / 2,550 kcal".
  - Right tile: Hydration quick counter "1,200 / 3,000 ml" with "+300" "+500" "電解質" mini buttons.
  - Wide tile below: 4-column or stacked Macro Progress Grid: 蛋白質 "29/96g", 碳水 "114/315g", 脂肪 "53/60g ⚠️僅剩7g" (amber border alert), 纖維 "2/25g".
- Quick-Add Pill Row: "豆漿", "乳清", "雞胸", "白飯", "水煮蛋".
- Meal Bento Cards: Clean left square photo thumbnail + structured right metadata ("早午餐｜外食｜酥皮蛋餅＋蘿蔔糕", "1,050 kcal · P29 C114 F53").

Screen 2: 補救模擬室 (Rescue & Macro Simulator)
- High-clarity alert Bento tile: "剩餘額度診斷：蛋白 -67g｜碳水 -201g｜脂肪僅剩 7g".
- Live Ghost-Preview comparison bars showing Base (solid) + Simulated Meal (hatched/ghost blue).
- Source filter tabs: "🏠 氣炸＋微波自煮" | "🏪 外食超商救援".
- Structured recipe cards ("氣炸紅椒雞胸 200g + 微波青菜 + 白飯2碗", badge "15min 零油", macro delta chips) + "預覽" and "加入晚餐" buttons.
- 4 compact macro simulation sliders at the bottom.

Screen 3: AI 拍照快記 (AI Snap & Log)
- Split photo capture box ("拍食物" / "選相簿") + note input field.
- Selectable context chips ("外食", "自煮", "獨享", "分食", "半醬").
- AI parsed items table + "份量調整 1.0x" slider + bold cobalt "寫入並同步紀錄" button.

Screen 4: 月曆趨勢 (Calendar & Streaks)
- Bento stat row: "連勝 6 天" | "均蛋白 108g" | "控油 82%".
- Crisp Bento calendar heatmap with color-coded date tiles and A/B/C micro-tags.
- Bottom card displaying clicked date's food photo thumbnail & macro summary.
```

---

### 追加提示詞：選定喜歡的方向後，請 Stitch 補齊「設定抽屜＋邊界狀態」

> 當你在上面 3 種風格中挑定最喜歡的一款後，可在該畫布**繼續對話**貼入這段追加提示詞，請 Stitch 用完全相同的色票與字體產出最後一組關鍵畫面：

```text
Using the exact same design system, color palette, typography, and Traditional Chinese (繁體中文) UI language as the selected screens, generate 3 additional mobile screens/states side-by-side:

1. 設定與雲端同步抽屜 (Settings & Sync Modal):
   - Clean bottom sheet or modal with masked input fields for "Gemini API Key" and "GitHub Personal Access Token", text input for "GitHub Repo (e.g. user/chef-diet)", "測試連線" button, "立即手動同步 Markdown" button with timestamp "上次同步：2分鐘前", and editable list of "1秒快加常用項目".
2. 空白與 AI 掃描載入態 (Empty State & AI Analyzing Skeleton):
   - Top half shows Today Dashboard empty state ("0 / 2,550 kcal", friendly prompt "今天還沒開吃！先確認今日為 A / B / C 日型" with buttons "📷 拍第一餐" and "⚡ 常用補給快加").
   - Bottom half shows the AI Snap card in active scanning state with shimmering skeleton bars and "AI 正在估算份量與烹調用油..." status.
3. 離線待同步與爆脂警示態 (Offline Sync & Fat-Cap Alert):
   - Show the top header badge in amber yellow "● 待同步 (1) · 離線暫存於手機", plus a prominent inline alert banner under the fat progress bar: "⚠️ 脂肪已達 58/60g 上限！點此切換零油自煮補救方案 →".
```

---

## 5. Step 2 → Step 3 交棒檢核清單（從 Stitch 匯出回 AGY）

1. 在 Google Stitch 選定最順眼、手機單手最好讀的一套設計後，於 Stitch 右上角點 **Export / Download** 匯出（通常會包含 `code.html`、`DESIGN.md` 與畫面截圖 `screen.png`）。
2. 在本專案建立資料夾 `stitch_export\`（完整路徑：`c:\Users\介和柔\Desktop\Agent專案總理\大廚是誰\stitch_export\`），把匯出的檔案放進去。
3. 回到這裡告訴 AGY：**「我選好 Stitch 設計並放進 `stitch_export` 了，開始接邏輯！」**  
   接下來 AGY 就會為你：
   - 依 `DESIGN.md` 鎖定色票、字級與元件結構，拆成可安裝的 **PWA 手機網頁 App**（含 `manifest.json` 與離線快取 Service Worker）。
   - 串接 **瀏覽器圖片壓縮（50–80 KB）**＋ **Gemini API 視覺營養分析**（自動注入你的身體基準與餐具比例尺）。
   - 串接 **GitHub 私有庫 API 雙向同步**，手機記帳自動同步更新 `飲食紀錄_YYYY-MM.md`，讓你出門用手機拍、回家電腦無縫接著看！
