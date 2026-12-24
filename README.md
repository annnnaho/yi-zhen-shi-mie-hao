# 一陣食咩好（香港版）

唔知食乜好？揀條件，隨機抽餐廳。參考台灣「等一下吃什麼」概念，改做香港版、全廣東話介面，唔要騎車。

- GPS 即時定位（`navigator.geolocation`）：GitHub Pages HTTPS 所有人有連結就用到、完全唔使 API key
  - 撳掣（「取得目前定位」或「幫我搵餐廳」）先問權限，唔會一開頁就彈窗
  - 室內訊號弱會自動降級用網絡定位再試，成功後自動配對最近港鐵站／地區並附地圖位置核對連結
  - 偵測 WhatsApp／IG／FB 內置瀏覽器並提醒轉用 Safari／Chrome（附一掣複製連結）
  - 定位失敗顯示分平台指引（iPhone Safari、Android Chrome、WhatsApp／IG）及一掣切換後備地區／港鐵站
- 地區・港鐵站後備（港島／九龍／新界分組＋搜尋篩選＋熱門地區快選），步行距離 500 米–3 公里
- 想食咩菜式／唔想食咩：預設標籤可以改名、刪除、新增（儲喺瀏覽器 localStorage）
- 用餐人數、人均預算、評分下限、只睇開緊嘅
- 出 1／2／3／5 間自己揀，少間快啲
- ⚡ 快速模式：淨係 Google Maps 做底
- 🍽 完整模式加料：餐廳圖片、OpenRice 食評、Threads／IG 食評，逐樣開關

## 重要：冇 backend 嘅限制

呢個係純靜態網站（HTML/CSS/JS），冇 server、冇 Muse 後台，所以：

1. **冇 API key 時（預設）**：撳「幫我搵餐廳」會出搜尋卡，一撳去
   Google Maps／OpenRice／Threads／IG 嘅搜尋結果頁睇即時餐廳、評分、
   價位、營業時間同食評。唔使錢、唔使 key，但餐廳名同相唔會直接
   顯示喺呢頁入面。
2. **加 Google Places API key 後**：頁內直接出餐廳名、評分、評論數、
   價位（$–$$$$）、地址、營業狀態；開咗「餐廳圖片」先載入相。
   OpenRice／Threads／IG 仍然係每間餐廳嘅搜尋連結（佢哋冇公開免費
   食評 API，唔好 scrape，唔好用登入 cookie）。

### 加 Places API key

1. Google Cloud Console 開 project，啟用 **Places API (New)**，開 billing。
2. 建立 API key，限制：
   - Application restriction：HTTP referrers，只加你嘅 GitHub Pages 網域，
     例如 `https://annnnaho.github.io/*`
   - API restriction：只准 Places API (New)
   - 設定每日配額上限，避免俾人濫用燒錢
3. 將 key 填入 `config.js` 嘅 `GOOGLE_PLACES_API_KEY`。
   ⚠️ 公開 repo 入面嘅 key 任何人都睇到，上面嘅網域限制一定要做。

## GitHub Pages 部署

1. GitHub 開新 repo，例如 `yi-zhen-shi-mie-hao`（Public）。
2. 將呢個資料夾入面嘅檔案（`index.html`、`styles.css`、`app.js`、
   `config.js`、`README.md`）上傳到 repo 根目錄。
   - 網頁上傳：repo → Add file → Upload files，拖入去，Commit。
   - 或者 git：`git init && git add . && git commit -m "一陣食咩好" && git branch -M main && git remote add origin https://github.com/annnnaho/yi-zhen-shi-mie-hao.git && git push -u origin main`
3. Repo → Settings → Pages → Build and deployment：
   Source 揀 **Deploy from a branch**，Branch 揀 `main` / `(root)`，Save。
4. 等一兩分鐘，網址會係：
   `https://annnnaho.github.io/yi-zhen-shi-mie-hao/`
5. GitHub Pages 係 HTTPS，所以瀏覽器定位（geolocation）用到，
   所有人開連結都可以授權定位；唔授權都可以改揀地區／港鐵站。

之後改任何檔案，push／commit 上去，Pages 會自動更新（唔使 Sync）。

## 用 Google Antigravity 改

1. Antigravity 開呢個資料夾（或者 clone 上面個 repo）。
2. 檔案分工：
   - `index.html`：版面同廣東話文案
   - `styles.css`：樣式
   - `app.js`：全部邏輯（定位、篩選、標籤編輯、搜尋連結、Places API）
   - `config.js`：API key（唔好 commit 真 key 上公開 repo，除非已做網域限制）
3. 可以直接叫 Antigravity 例如：
   - 「加埋天氣同排隊時間顯示」
   - 「接 Google Places API，完整模式先查 OpenRice／Threads／IG 連結」
   - 「加收藏餐廳同分享俾飯友」
4. 改完喺 Antigravity 入面 commit + push，GitHub Pages 自動更新。

## 本地測試

定位要 HTTPS 或者 localhost。喺資料夾行：

```bash
python3 -m http.server 8000
# 開 http://localhost:8000
```

直接開 `file://index.html` 定位多數會俾瀏覽器封，唔好咁測定位。

## 私隱

定位只喺你部機嘅瀏覽器用嚟砌搜尋連結／Places 查詢，冇 server 收集。
標籤同最近搜尋只儲喺 localStorage，可以喺頁面清除。
