"use strict";
const APP_VERSION = "20261224d";
window.APP_VERSION = APP_VERSION;
const $ = id => document.getElementById(id);
const enc = encodeURIComponent;
const esc = s => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const store = {
  get(k, d) { try { const v = localStorage.getItem("yszmh:" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("yszmh:" + k, JSON.stringify(v)); return true; } catch { return false; } }
};

// Hong Kong districts / MTR stations with coordinates (zero-API-key fallback + nearest-area match)
const AREA_GROUPS = [
  ["九龍", [
    ["旺角",22.3193,114.1694],["尖沙咀",22.2976,114.1722],["太子",22.3245,114.1683],["油麻地",22.3130,114.1706],
    ["佐敦",22.3049,114.1717],["柯士甸／西九龍",22.3047,114.1662],["觀塘",22.3122,114.2264],["九龍灣",22.3233,114.2141],
    ["鑽石山",22.3400,114.2017],["黃大仙",22.3418,114.1939],["樂富",22.3381,114.1872],["九龍塘",22.3369,114.1761],
    ["深水埗",22.3307,114.1622],["長沙灣",22.3354,114.1563],["荔枝角",22.3372,114.1483],["美孚",22.3380,114.1376],
    ["南昌",22.3267,114.1534],["奧運",22.3178,114.1602],["紅磡",22.3029,114.1816],["何文田",22.3093,114.1827],
    ["新蒲崗",22.3366,114.1965],["土瓜灣",22.3173,114.1877],["啟德",22.3303,114.1994],["油塘",22.2978,114.2372]
  ]],
  ["香港島", [
    ["中環",22.2819,114.1581],["上環",22.2864,114.1517],["金鐘",22.2790,114.1655],["灣仔",22.2775,114.1731],
    ["銅鑼灣",22.2802,114.1850],["天后",22.2827,114.1918],["炮台山",22.2879,114.1936],["北角",22.2910,114.2007],
    ["鰂魚涌",22.2879,114.2096],["太古",22.2846,114.2166],["西灣河",22.2815,114.2221],["筲箕灣",22.2791,114.2286],
    ["柴灣",22.2646,114.2371],["西營盤",22.2858,114.1426],["堅尼地城",22.2812,114.1289],["香港仔",22.2481,114.1549],
    ["黃竹坑",22.2481,114.1682]
  ]],
  ["新界及離島", [
    ["沙田",22.3826,114.1879],["大圍",22.3731,114.1786],["火炭",22.3953,114.1983],["石門",22.3879,114.2084],
    ["馬鞍山",22.4247,114.2316],["大埔",22.4446,114.1704],["太和",22.4510,114.1612],["粉嶺",22.4922,114.1387],
    ["上水",22.5011,114.1280],["元朗",22.4461,114.0352],["朗屏",22.4478,114.0254],["天水圍",22.4481,114.0049],
    ["屯門",22.3953,113.9731],["荃灣",22.3736,114.1178],["荃灣西",22.3687,114.1097],["葵芳",22.3570,114.1279],
    ["葵興",22.3632,114.1312],["荔景",22.3484,114.1261],["青衣",22.3585,114.1072],["將軍澳",22.3075,114.2600],
    ["調景嶺",22.3043,114.2526],["坑口",22.3156,114.2644],["寶琳",22.3225,114.2581],["康城",22.2958,114.2689],
    ["東涌",22.2892,113.9415]
  ]]
];
const AREAS = [];
AREA_GROUPS.forEach(([group, list]) => list.forEach(([name, lat, lng]) => AREAS.push({ name, lat, lng, group })));
const QUICK_AREAS = ["旺角", "尖沙咀", "銅鑼灣", "中環", "觀塘", "沙田", "荃灣", "元朗"];

const DEFAULTS = {
  cuisine: ["乜都得","茶餐廳","日本菜","韓國菜","泰國菜","西餐","中菜","粉麵","壽司","燒肉","火鍋","甜品","咖啡"],
  exclude: ["牛肉","海鮮","辣","炸嘢","麵食","飯類","火鍋","快餐店"]
};

const savedAreaName = store.get("areaName", "旺角");
const initialArea = AREAS.find(a => a.name === savedAreaName) || AREAS[0];

const state = {
  locMode: "geo",
  coords: null, // { lat, lng, accuracy, at, nearest: { area, distMeters } }
  geoBusy: false,
  area: initialArea,
  radius: store.get("radius", 1000),
  cuisine: new Set(), exclude: new Set(),
  people: "1 人獨食", budget: "不限", rating: 0, openNow: true,
  count: store.get("count", 1),
  images: store.get("images", false), openrice: store.get("openrice", false), social: store.get("social", false),
  presets: store.get("presets", JSON.parse(JSON.stringify(DEFAULTS)))
};

function detectEnv() {
  const ua = navigator.userAgent || "";
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isWhatsApp = /WhatsApp/i.test(ua);
  const isIG = /Instagram/i.test(ua);
  const isFB = /FBAN|FBAV|FB_IAB/i.test(ua);
  const isThreads = /Barcelona/i.test(ua);
  const isLine = /\bLine\//i.test(ua);
  const isWeChat = /MicroMessenger/i.test(ua);
  const isIOSWebView = isIOS && !/Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
  const isInApp = isWhatsApp || isIG || isFB || isThreads || isLine || isWeChat || isIOSWebView;
  let inAppName = "";
  if (isWhatsApp) inAppName = "WhatsApp";
  else if (isIG) inAppName = "Instagram";
  else if (isFB) inAppName = "Facebook";
  else if (isThreads) inAppName = "Threads";
  else if (isLine) inAppName = "LINE";
  else if (isWeChat) inAppName = "WeChat";
  else if (isIOSWebView) inAppName = "App 內置瀏覽器";
  return {
    isIOS, isAndroid, isInApp, inAppName,
    isSecure: window.isSecureContext !== false && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")
  };
}
const ENV = detectEnv();

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function findNearestArea(lat, lng) {
  let best = null, bestDist = Infinity;
  for (const a of AREAS) {
    const d = distanceMeters(lat, lng, a.lat, a.lng);
    if (d < bestDist) { best = a; bestDist = d; }
  }
  return { area: best, distMeters: bestDist };
}

function formatDist(m) {
  return m >= 1000 ? (m / 1000).toFixed(1) + " 公里" : m + " 米";
}

function copyPageLink(btn) {
  const url = location.href;
  const done = () => {
    if (!btn) return;
    const orig = btn.dataset.orig || btn.textContent;
    btn.dataset.orig = orig;
    btn.textContent = "✓ 已複製連結";
    setTimeout(() => { btn.textContent = orig; }, 2200);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
  } else {
    fallbackCopy(url, done);
  }
}
function fallbackCopy(text, onDone) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); document.execCommand("copy");
    document.body.removeChild(ta); onDone();
  } catch {
    prompt("請長按複製呢條 HTTPS 連結：", text);
  }
}

// Pill & tag helpers
function pillGroup(el, items, get, set, label) {
  el.innerHTML = "";
  items.forEach(it => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "pill" + (get() === it ? " active" : "");
    b.textContent = label ? label(it) : it;
    b.onclick = () => { set(it); pillGroup(el, items, get, set, label); refreshHints(); };
    el.appendChild(b);
  });
}
function tagPills(kind) {
  const el = $(kind + "Pills"); el.innerHTML = "";
  state.presets[kind].forEach(t => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "pill" + (state[kind].has(t) ? " active" : "");
    b.textContent = t;
    b.onclick = () => {
      if (state[kind].has(t)) {
        state[kind].delete(t);
      } else {
        if (kind === "cuisine") {
          if (t === "乜都得") state[kind].clear();
          else state[kind].delete("乜都得");
        }
        state[kind].add(t);
      }
      tagPills(kind);
    };
    el.appendChild(b);
  });
  $(kind === "cuisine" ? "cuisineClear" : "excludeClear").hidden = state[kind].size === 0;
}
function openEditor(kind) {
  const box = $(kind + "Editor"); box.hidden = !box.hidden; if (box.hidden) return;
  box.innerHTML = "";
  state.presets[kind].forEach((t, i) => {
    const row = document.createElement("div"); row.className = "row";
    const inp = document.createElement("input"); inp.type = "text"; inp.value = t;
    inp.onchange = () => { const v = inp.value.trim(); if (v) { state.presets[kind][i] = v; } };
    const del = document.createElement("button"); del.type = "button"; del.className = "ghost"; del.textContent = "刪除";
    del.onclick = () => { state.presets[kind].splice(i, 1); state[kind].delete(t); openEditor(kind); box.hidden = false; tagPills(kind); };
    row.append(inp, del); box.appendChild(row);
  });
  const addRow = document.createElement("div"); addRow.className = "row";
  const addInp = document.createElement("input"); addInp.type = "text"; addInp.placeholder = "新增標籤";
  const addBtn = document.createElement("button"); addBtn.type = "button"; addBtn.className = "ghost"; addBtn.textContent = "新增";
  addBtn.onclick = () => { const v = addInp.value.trim(); if (v && !state.presets[kind].includes(v)) state.presets[kind].push(v); openEditor(kind); box.hidden = false; tagPills(kind); };
  addRow.append(addInp, addBtn); box.appendChild(addRow);
  const foot = document.createElement("div"); foot.className = "row gap";
  const save = document.createElement("button"); save.type = "button"; save.className = "ghost"; save.textContent = "儲存";
  save.onclick = () => { store.set("presets", state.presets); box.hidden = true; tagPills(kind); };
  const reset = document.createElement("button"); reset.type = "button"; reset.className = "ghost"; reset.textContent = "回復預設";
  reset.onclick = () => { state.presets[kind] = [...DEFAULTS[kind]]; store.set("presets", state.presets); box.hidden = true; tagPills(kind); };
  foot.append(save, reset); box.appendChild(foot);
}
document.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => openEditor(b.dataset.edit));
$("cuisineClear").onclick = () => { state.cuisine.clear(); tagPills("cuisine"); };
$("excludeClear").onclick = () => { state.exclude.clear(); $("customExclude").value = ""; tagPills("exclude"); };
$("addExclude").onclick = () => {
  const v = $("customExclude").value.trim(); if (!v) return;
  if (!state.presets.exclude.includes(v)) state.presets.exclude.push(v);
  state.exclude.add(v); $("customExclude").value = ""; store.set("presets", state.presets); tagPills("exclude");
};

// Location mode & Area / MTR fallback
$("modeGeo").onclick = () => setLocMode("geo");
$("modeArea").onclick = () => setLocMode("area");
function setLocMode(m) {
  state.locMode = m;
  $("modeGeo").classList.toggle("active", m === "geo");
  $("modeArea").classList.toggle("active", m === "area");
  $("geoBox").hidden = m !== "geo";
  $("areaBox").hidden = m !== "area";
  $("locHint").textContent = m === "geo" ? "用手機即時 GPS 搜尋（唔使 API key）" : "揀地區／港鐵站搜尋（後備免定位）";
  refreshHints();
}

function renderAreaSelect(filterText) {
  const q = (filterText || "").trim().toLowerCase();
  const sel = $("areaSelect");
  sel.innerHTML = "";
  let firstMatch = null;
  let hasSelected = false;
  AREA_GROUPS.forEach(([groupName, list]) => {
    const matched = list.filter(([name]) => !q || name.toLowerCase().includes(q) || groupName.toLowerCase().includes(q));
    if (!matched.length) return;
    const og = document.createElement("optgroup");
    og.label = groupName;
    matched.forEach(([name]) => {
      const areaObj = AREAS.find(a => a.name === name);
      if (!firstMatch) firstMatch = areaObj;
      const o = document.createElement("option");
      o.value = name;
      o.textContent = name;
      if (state.area && state.area.name === name) { o.selected = true; hasSelected = true; }
      og.appendChild(o);
    });
    sel.appendChild(og);
  });
  if (!sel.options.length) {
    const o = document.createElement("option");
    o.value = ""; o.textContent = "搵唔到呢個地區，試下清走搜尋字";
    sel.appendChild(o);
  } else if (!hasSelected && firstMatch) {
    state.area = firstMatch;
    sel.value = firstMatch.name;
    store.set("areaName", firstMatch.name);
    if ($("searchHint")) refreshHints();
  }
  renderQuickAreas();
}

function renderQuickAreas() {
  const el = $("quickAreas");
  el.innerHTML = "";
  QUICK_AREAS.forEach(name => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pill" + (state.area && state.area.name === name ? " active" : "");
    b.textContent = name;
    b.onclick = () => {
      const found = AREAS.find(a => a.name === name);
      if (!found) return;
      state.area = found;
      store.set("areaName", found.name);
      $("areaFilter").value = "";
      renderAreaSelect("");
      refreshHints();
    };
    el.appendChild(b);
  });
}

$("areaFilter").oninput = e => renderAreaSelect(e.target.value);
$("areaSelect").onchange = e => {
  const found = AREAS.find(a => a.name === e.target.value);
  if (found) { state.area = found; store.set("areaName", found.name); renderQuickAreas(); refreshHints(); }
};
renderAreaSelect("");

// Passive environment warning on load (NO geolocation request until button click!)
function renderEnvBanner() {
  const box = $("inAppWarn");
  if (!ENV.isSecure) {
    box.hidden = false;
    box.innerHTML =
      `<strong>⚠️ 呢個網址唔係 HTTPS，瀏覽器會封鎖 GPS 定位。</strong><br>` +
      `請用 GitHub Pages 嘅 <code>https://</code> 連結開呢頁（唔好用檔案直接開或普通 http），或者改揀地區／港鐵站。` +
      `<div class="help-actions"><button type="button" class="ghost accent" data-act="fallback">🚇 改揀地區／港鐵站</button></div>`;
  } else if (ENV.isInApp) {
    box.hidden = false;
    box.innerHTML =
      `<strong>💬 偵測到你喺 ${esc(ENV.inAppName)} 內置瀏覽器開緊呢頁</strong><br>` +
      `內置瀏覽器成日會封鎖 GPS 定位。建議撳右上／右下角「⋯」揀 <b>用 Safari／Chrome 開啟</b>，或者複製連結貼去瀏覽器開；唔想轉瀏覽器亦可以直接揀地區／港鐵站。` +
      `<div class="help-actions">` +
      `<button type="button" class="ghost" data-act="copy">📋 複製連結</button>` +
      `<button type="button" class="ghost accent" data-act="fallback">🚇 改揀地區／港鐵站</button>` +
      `</div>`;
  } else {
    box.hidden = true;
    return;
  }
  wireHelpActions(box);
}

function wireHelpActions(container) {
  const fb = container.querySelector('[data-act="fallback"]');
  if (fb) fb.onclick = () => { setLocMode("area"); $("areaBox").scrollIntoView({ behavior: "smooth", block: "nearest" }); $("areaFilter").focus(); };
  const retry = container.querySelector('[data-act="retry"]');
  if (retry) retry.onclick = () => { requestGeo().catch(() => {}); };
  const cp = container.querySelector('[data-act="copy"]');
  if (cp) cp.onclick = () => copyPageLink(cp);
}

function setGeoStatus(text, kind) {
  const el = $("geoStatus");
  el.textContent = text;
  el.className = "hint geo-status" + (kind ? " " + kind : "");
}

function renderGeoHelp(errInfo) {
  const box = $("geoHelp");
  const isDesktop = !ENV.isIOS && !ENV.isAndroid;
  const openInApp = ENV.isInApp || isDesktop || (errInfo && errInfo.reason === "denied");
  const openIOS = ENV.isIOS || isDesktop;
  const openAndroid = ENV.isAndroid || isDesktop;

  const head = errInfo
    ? `⚠️ ${esc(errInfo.title)}：${esc(errInfo.detail)}`
    : `📖 GPS 定位設定指引（唔使 API key，有 HTTPS 連結就用到）`;

  const badge = (cond, label) => cond ? `<span class="badge">${label}</span>` : "";

  box.innerHTML =
    `<div class="geo-help-head">${head}</div>` +
    `<div class="help-actions">` +
    `<button type="button" class="ghost accent" data-act="fallback">🚇 改揀地區／港鐵站</button>` +
    `<button type="button" class="ghost" data-act="retry">🔄 再試一次定位</button>` +
    `<button type="button" class="ghost" data-act="copy">📋 複製連結去 Safari／Chrome 開</button>` +
    `</div>` +
    `<details class="${ENV.isInApp ? "detected" : ""}" ${openInApp ? "open" : ""}>` +
      `<summary><span>💬 WhatsApp／IG／FB 入面開唔到定位？</span>${badge(ENV.isInApp, "你而家喺 " + esc(ENV.inAppName))}</summary>` +
      `<ol>` +
        `<li>WhatsApp、Instagram、Facebook、Threads 嘅內置瀏覽器通常會封鎖 GPS 權限。</li>` +
        `<li><b>iPhone：</b>撳畫面右下角／右上角「⋯」或分享圖示 → 揀 <b>「在 Safari 開啟」</b>。</li>` +
        `<li><b>Android：</b>撳畫面右上角「⋮」→ 揀 <b>「在 Chrome 開啟」</b>（或「在瀏覽器開啟」）。</li>` +
        `<li>或者撳上面 <b>「📋 複製連結」</b>，直接貼去 Safari／Chrome 網址列開就用到。</li>` +
      `</ol>` +
    `</details>` +
    `<details class="${ENV.isIOS && !ENV.isInApp ? "detected" : ""}" ${openIOS ? "open" : ""}>` +
      `<summary><span>📱 iPhone（Safari）開啟定位步驟</span>${badge(ENV.isIOS, "偵測到 iPhone/iPad")}</summary>` +
      `<ol>` +
        `<li>開手機 <b>設定 → 私隱與保安 → 定位服務</b>，確保最頂開關已開啟。</li>` +
        `<li>同一頁向下拉，搵 <b>Safari 網站</b> → 揀 <b>「使用 App 期間」</b>，並開啟 <b>「準確位置」</b>。</li>` +
        `<li>返去 Safari，撳網址列左邊 <b>「AA」／設定圖示 → 網站設定 → 位置 → 允許</b>。</li>` +
        `<li>重新整理呢頁，再撳 <b>「📍 取得目前定位」</b>。</li>` +
      `</ol>` +
    `</details>` +
    `<details class="${ENV.isAndroid && !ENV.isInApp ? "detected" : ""}" ${openAndroid ? "open" : ""}>` +
      `<summary><span>🤖 Android（Chrome）開啟定位步驟</span>${badge(ENV.isAndroid, "偵測到 Android")}</summary>` +
      `<ol>` +
        `<li>由手機頂部拉落嚟，確保已開啟 <b>「位置資訊／GPS」</b>。</li>` +
        `<li>喺 Chrome 撳網址列左邊 <b>鎖頭／設定圖示 → 權限 → 位置 → 允許</b>，再重新整理。</li>` +
        `<li>如果依然失敗：去手機 <b>設定 → 應用程式 → Chrome → 權限 → 位置 → 僅在使用應用程式時允許</b>（並開「使用精確位置」）。</li>` +
      `</ol>` +
    `</details>`;
  box.hidden = false;
  wireHelpActions(box);
}

$("toggleGeoHelp").onclick = () => {
  const box = $("geoHelp");
  if (!box.hidden) { box.hidden = true; return; }
  renderGeoHelp(null);
};

function classifyGeoError(err) {
  if (err && err.reason) return err;
  const code = err && err.code;
  if (code === 1) {
    return {
      reason: "denied", code: 1,
      title: "定位權限被拒或俾瀏覽器封咗",
      detail: ENV.isInApp
        ? `你喺 ${ENV.inAppName} 內置瀏覽器開緊，請用 Safari／Chrome 開呢條連結，或者改揀地區／港鐵站。`
        : "請跟下面指引允許網站存取位置，或者直接改揀地區／港鐵站。"
    };
  }
  if (code === 3) {
    return {
      reason: "timeout", code: 3,
      title: "定位逾時",
      detail: "室內、地鐵站或高樓之間 GPS 訊號可能較慢，可以再試一次，或者改揀地區／港鐵站。"
    };
  }
  return {
    reason: "unavailable", code: code || 2,
    title: "暫時定唔到你嘅位置",
    detail: "請確認手機已開定位服務／GPS，或者改揀地區／港鐵站。"
  };
}

// IMPORTANT: Called ONLY from user button clicks (never on page load).
function getPosition(onProgress) {
  return new Promise((resolve, reject) => {
    if (!ENV.isSecure) {
      return reject({
        reason: "insecure",
        title: "需要 HTTPS 先用到定位",
        detail: "瀏覽器規定只有 HTTPS 網頁（例如 GitHub Pages）先可以問 GPS 權限。請用 HTTPS 連結開，或者改揀地區／港鐵站。"
      });
    }
    if (!navigator.geolocation) {
      return reject({
        reason: "unsupported",
        title: "瀏覽器唔支援定位",
        detail: "呢部機或瀏覽器唔支援 navigator.geolocation，請改揀地區／港鐵站。"
      });
    }
    const onSuccess = p => {
      const lat = p.coords.latitude;
      const lng = p.coords.longitude;
      const accuracy = Math.round(p.coords.accuracy || 0);
      const nearest = findNearestArea(lat, lng);
      resolve({ lat, lng, accuracy, at: Date.now(), nearest });
    };
    // Stage 1: high-accuracy GPS (direct in user gesture)
    navigator.geolocation.getCurrentPosition(
      onSuccess,
      err => {
        if (err.code === 1) return reject(classifyGeoError(err));
        // Stage 2: network/Wi-Fi fallback for indoor HK malls/MTR
        if (onProgress) onProgress("室內 GPS 訊號較弱，轉用網絡定位再試緊…");
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          err2 => reject(classifyGeoError(err2)),
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });
}

function applyGeoSuccess(coords) {
  state.coords = coords;
  const near = coords.nearest;
  const inHK = near && near.distMeters <= 4000;
  const accText = coords.accuracy ? ` · 準確度 ±${coords.accuracy} 米` : "";
  const coordText = `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`;
  const statusMsg = inHK
    ? `定位成功 ✓ 約喺 ${near.area.name} 附近（約 ${formatDist(near.distMeters)}${accText}）`
    : `定位成功 ✓（${coordText}${accText}）`;
  setGeoStatus(statusMsg, "ok");
  $("getGeo").textContent = "🔄 重新定位";
  const mapLink = $("geoMapLink");
  mapLink.href = `https://www.google.com/maps/search/?api=1&query=${coords.lat.toFixed(6)},${coords.lng.toFixed(6)}`;
  mapLink.hidden = false;
  $("geoHelp").hidden = true;
  // Sync fallback dropdown to nearest HK station for convenience
  if (inHK) {
    state.area = near.area;
    store.set("areaName", near.area.name);
    $("areaFilter").value = "";
    renderAreaSelect("");
  }
}

let geoPromise = null;
function requestGeo() {
  if (geoPromise) return geoPromise;
  state.geoBusy = true;
  const btn = $("getGeo");
  btn.disabled = true;
  btn.textContent = "📡 定位緊…";
  setGeoStatus("問緊瀏覽器定位權限／搵緊你嘅位置…", "");
  geoPromise = getPosition(msg => setGeoStatus(msg, ""))
    .then(coords => {
      applyGeoSuccess(coords);
      return coords;
    })
    .catch(e => {
      const info = classifyGeoError(e);
      setGeoStatus(`${info.title}（見下面指引，或者改揀地區／港鐵站）`, "err");
      btn.textContent = "📍 取得目前定位";
      renderGeoHelp(info);
      throw info;
    })
    .finally(() => {
      state.geoBusy = false;
      btn.disabled = false;
      geoPromise = null;
    });
  return geoPromise;
}

$("getGeo").onclick = () => { requestGeo().catch(() => {}); };

// Filters
pillGroup($("radiusPills"), [500, 1000, 1500, 3000], () => state.radius,
  v => { state.radius = v; store.set("radius", v); }, v => v >= 1000 ? (v / 1000) + " 公里" : v + " 米");
pillGroup($("peoplePills"), ["1 人獨食", "2–4 人", "5 人以上"], () => state.people, v => state.people = v);
pillGroup($("budgetPills"), ["不限", "$50 以下", "$50–100", "$100–200", "$200 以上"], () => state.budget, v => state.budget = v);
pillGroup($("ratingPills"), [0, 3.5, 4.0, 4.5], () => state.rating, v => state.rating = v, v => v === 0 ? "不限" : v + " 分以上");
$("openNow").onclick = () => { state.openNow = !state.openNow; $("openNow").classList.toggle("active", state.openNow); };
pillGroup($("countPills"), [1, 2, 3, 5], () => state.count,
  v => { state.count = v; store.set("count", v); }, v => v === 1 ? "1 間 ⚡" : v + " 間");

// Complete / fast toggles
function syncToggles() {
  [["tglImages", "images"], ["tglOpenRice", "openrice"], ["tglSocial", "social"]].forEach(([id, k]) => {
    $(id).classList.toggle("on", state[k]);
    $(id).querySelector("b").textContent = state[k] ? "要" : "唔要";
    store.set(k, state[k]);
  });
  const pairs = [[state.images, "餐廳圖片"], [state.openrice, "OpenRice 食評"], [state.social, "Threads／IG 食評"]];
  const on = pairs.filter(([v]) => v).map(([, l]) => l);
  const off = pairs.filter(([v]) => !v).map(([, l]) => l);
  $("modeFull").classList.toggle("active", on.length === 3);
  $("modeFast").classList.toggle("active", on.length === 0);
  $("modeHint").textContent = on.length === 0
    ? "⚡ 快速模式：淨係用 Google Maps（圖片、OpenRice、Threads／IG 全部跳過唔請求，最快有結果）。"
    : "會查：" + on.join("、") + (off.length ? "；已關閉（跳過唔請求）：" + off.join("、") : "（全部加料已開啟）") + "。";
  refreshHints();
  if (typeof lastSearch !== "undefined" && lastSearch) renderLiveResults();
}
$("tglImages").onclick = () => { state.images = !state.images; syncToggles(); };
$("tglOpenRice").onclick = () => { state.openrice = !state.openrice; syncToggles(); };
$("tglSocial").onclick = () => { state.social = !state.social; syncToggles(); };
$("modeFull").onclick = () => { state.images = state.openrice = state.social = true; syncToggles(); };
$("modeFast").onclick = () => { state.images = state.openrice = state.social = false; syncToggles(); };

function refreshHints() {
  $("radiusHint").textContent = "搜尋半徑 " + (state.radius >= 1000 ? state.radius / 1000 + " 公里" : state.radius + " 米");
  $("countHint").textContent = state.count === 1 ? "只搵最啱嗰 1 間，最快有得食。" : "出 " + state.count + " 間，有得揀。";
  const locText = state.locMode === "geo" ? "📍 目前定位" : ("🚇 " + (state.area ? state.area.name : "地區"));
  $("searchHint").textContent = locText + " · 出 " + state.count + " 間" + (!state.images && !state.openrice && !state.social ? " · ⚡ 快速模式" : "");
}

const API_KEY = (window.CONFIG && window.CONFIG.GOOGLE_PLACES_API_KEY || "").trim();
let backendPlacesEnabled = false;
let lastSearch = null; // { allPlaces, displayPlaces, heroIdx, sort, meta }

function updateApiNote() {
  const el = $("apiNote");
  if (backendPlacesEnabled || API_KEY) {
    el.className = "note live";
    el.textContent = "✅ 已接通即時餐廳資料＋免登入 GPS 定位：揀好條件撳「幫我搵餐廳」即抽出附近真實餐廳、評分同營業時間！";
  } else {
    el.className = "note";
    el.textContent = "✅ 免 API key 模式：GPS 定位完全免費、有連結就用到！撳掣會帶住你嘅即時 GPS 座標同篩選條件開 Google Maps／OpenRice／Threads／IG 搜尋。";
  }
}
updateApiNote();

// Check if Cloud Run backend Places proxy is active (silent 404 fallback on static GitHub Pages)
fetch("/api/status").then(r => r.ok ? r.json() : null).then(d => {
  if (d && d.placesEnabled) { backendPlacesEnabled = true; updateApiNote(); }
}).catch(() => {});

// Search-link builders (also used as OpenRice/Threads/IG links & static fallback)
function zoomForRadius(r) {
  if (r <= 500) return 16;
  if (r <= 1500) return 15;
  return 14;
}

function queryText(placeName, angle) {
  const cuisine = [...state.cuisine].filter(c => c !== "乜都得").join(" ");
  const excl = [...state.exclude].map(x => "-" + x).join(" ");
  const budget = state.budget !== "不限" ? state.budget : "";
  return [cuisine || "餐廳", angle || "", placeName || "", budget, excl].filter(Boolean).join(" ");
}

function placesQueryText(placeName) {
  const cuisine = [...state.cuisine].filter(c => c !== "乜都得").join(" ");
  return [placeName || "", cuisine || "餐廳"].filter(Boolean).join(" ").trim();
}

function cleanAreaForOpenRice(textArea, address) {
  const raw = String(textArea || "").split(/[\/／]+/)[0].trim();
  if (raw) return raw;
  const addr = String(address || "");
  if (addr) {
    const matched = AREAS.find(a => addr.includes(a.name.split(/[\/／]+/)[0]));
    if (matched) return matched.name.split(/[\/／]+/)[0];
  }
  return "";
}

function isSafeOpenRiceUrl(raw) {
  if (!raw || typeof raw !== "string") return false;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    return u.protocol === "https:" &&
      (host === "www.openrice.com" || host === "openrice.com") &&
      u.pathname.startsWith("/zh/hongkong/");
  } catch {
    return false;
  }
}

function buildOpenRiceSearchUrl({ restaurantName, textArea, address, mapQuery }) {
  const cleanRestName = restaurantName
    ? String(restaurantName).replace(/\s*[\(（][^)）]{1,28}[\)）]\s*$/g, "").trim() || String(restaurantName).trim()
    : "";
  const cleanWhere = cleanAreaForOpenRice(textArea, address);
  const what = cleanRestName || String(mapQuery || "").trim() || queryText(cleanWhere || "香港") || "餐廳";
  const u = new URL("https://www.openrice.com/zh/hongkong/restaurants");
  u.searchParams.set("what", what);
  if (cleanWhere) u.searchParams.set("where", cleanWhere);
  return u.toString();
}

function openRiceKey(name, area) {
  return `${String(name || "").trim().toLowerCase()}|${String(area || "").trim().toLowerCase()}`;
}

const openRiceCache = new Map(); // key -> { found, url }
const openRiceInFlight = new Map(); // key -> Promise

function fetchOpenRiceDirectUrl(name, area) {
  const key = openRiceKey(name, area);
  if (openRiceCache.has(key)) return Promise.resolve(openRiceCache.get(key));
  if (openRiceInFlight.has(key)) return openRiceInFlight.get(key);
  const prom = fetch("/api/openrice/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, area: area || "" })
  })
    .then(resp => resp.ok ? resp.json() : { found: false, url: "" })
    .catch(() => ({ found: false, url: "" }))
    .then(data => {
      const validUrl = data && data.found && isSafeOpenRiceUrl(data.url) ? data.url : "";
      const out = { found: Boolean(validUrl), url: validUrl };
      openRiceCache.set(key, out);
      return out;
    })
    .finally(() => { openRiceInFlight.delete(key); });
  openRiceInFlight.set(key, prom);
  return prom;
}

function hydrateOpenRiceLinks(container) {
  if (!state.openrice || !backendPlacesEnabled) return; // Truly skip when OpenRice toggle is OFF
  container.querySelectorAll("a.openrice-link[data-or-key]").forEach(a => {
    if (a.dataset.orResolved === "restaurant") return;
    const key = a.dataset.orKey || "";
    const name = a.dataset.orName || "";
    const area = a.dataset.orArea || "";
    if (!name) return;
    const apply = res => {
      if (!a.isConnected) return;
      if (res && res.found && isSafeOpenRiceUrl(res.url)) {
        a.href = res.url;
        a.dataset.orResolved = "restaurant";
        a.title = "直接開啟 OpenRice 餐廳專頁";
      }
    };
    if (openRiceCache.has(key)) {
      apply(openRiceCache.get(key));
      return;
    }
    fetchOpenRiceDirectUrl(name, area).then(apply);
  });
}

function buildLinks(opts) {
  const { restaurantName, mapQuery, textArea, address, lat, lng, googleMapsUri, phone, openRiceUrl } = opts;
  const links = [];
  if (phone) {
    const telHref = "tel:" + phone.replace(/[^\d+]/g, "");
    links.push({ text: "📞 打電話", href: telHref, blank: false });
  }
  if (googleMapsUri) {
    links.push({ text: "🧭 Google Maps", href: googleMapsUri, blank: true });
  } else if (restaurantName) {
    const q = restaurantName + (textArea ? " " + textArea : "");
    links.push({ text: "🧭 Google Maps", href: "https://www.google.com/maps/search/?api=1&query=" + enc(q), blank: true });
  } else if (lat != null && lng != null) {
    const z = zoomForRadius(state.radius);
    const cleanQuery = mapQuery.replace(/[\/／]+/g, " ").trim() || "餐廳";
    links.push({ text: "🧭 Google Maps", href: `https://www.google.com/maps/search/${enc(cleanQuery)}/@${lat.toFixed(6)},${lng.toFixed(6)},${z}z`, blank: true });
  } else {
    links.push({ text: "🧭 Google Maps", href: "https://www.google.com/maps/search/?api=1&query=" + enc(mapQuery), blank: true });
  }
  if (state.openrice) {
    const cleanWhere = cleanAreaForOpenRice(textArea, address);
    const key = restaurantName ? openRiceKey(restaurantName, cleanWhere) : "";
    const cached = key ? openRiceCache.get(key) : null;
    const resolvedDirect = isSafeOpenRiceUrl(openRiceUrl)
      ? openRiceUrl
      : (cached && cached.found && isSafeOpenRiceUrl(cached.url) ? cached.url : "");
    const finalOpenRiceHref = resolvedDirect || buildOpenRiceSearchUrl({ restaurantName, textArea, address, mapQuery });
    links.push({
      text: "🍚 OpenRice",
      href: finalOpenRiceHref,
      blank: true,
      cls: "openrice-link",
      attrs: restaurantName
        ? ` data-or-key="${esc(key)}" data-or-name="${esc(restaurantName)}" data-or-area="${esc(cleanWhere)}" data-or-resolved="${resolvedDirect ? "restaurant" : "search"}"`
        : ' data-or-resolved="search"'
    });
  }
  if (state.social) {
    const keyword = restaurantName || [textArea || "香港", [...state.cuisine].filter(c => c !== "乜都得")[0] || "餐廳"].filter(Boolean).join(" ");
    links.push({ text: "🧵 Threads", href: "https://www.threads.net/search?q=" + enc(keyword + " 推薦"), blank: true });
    links.push({ text: "📸 IG", href: "https://www.instagram.com/explore/search/keyword/?q=" + enc(keyword + " 美食"), blank: true });
  }
  return links;
}

function renderLinksHTML(links) {
  return links.map(l => {
    const cls = l.cls ? ` class="${esc(l.cls)}"` : "";
    const targetRel = l.blank ? ' target="_blank" rel="noopener noreferrer"' : "";
    const extra = l.attrs || "";
    return `<a${cls} href="${esc(l.href)}"${targetRel}${extra}>${l.text}</a>`;
  }).join("");
}

function cardHTML(r) {
  const links = renderLinksHTML(buildLinks({
    restaurantName: r.restaurantName || "",
    mapQuery: r.mapQuery || queryText(r.place),
    textArea: r.textArea || r.place || "",
    address: r.address || "",
    lat: r.lat, lng: r.lng
  }));
  const img = state.images && r.photo ? `<img src="${esc(r.photo)}" alt="${esc(r.title)} 圖片預覽" loading="lazy">` : "";
  const meta = [
    r.rating ? "⭐ " + r.rating + (r.reviews ? " (" + r.reviews + " 則評論)" : "") : "",
    r.price || "", r.address || "",
    r.open === true ? "營業中" : r.open === false ? "已休息" : ""
  ].filter(Boolean).map(esc).join(" · ");
  return `<article class="result">${img}<h3>${esc(r.title)}</h3><div class="meta">${meta}</div><div class="links">${links}</div></article>`;
}

const PRICE_SYMBOL = {
  PRICE_LEVEL_INEXPENSIVE: "$",
  PRICE_LEVEL_MODERATE: "$$",
  PRICE_LEVEL_EXPENSIVE: "$$$",
  PRICE_LEVEL_VERY_EXPENSIVE: "$$$$"
};

function budgetMatches(priceLevel) {
  if (state.budget === "不限" || !priceLevel) return 0;
  const map = {
    "$50 以下": ["PRICE_LEVEL_INEXPENSIVE"],
    "$50–100": ["PRICE_LEVEL_INEXPENSIVE", "PRICE_LEVEL_MODERATE"],
    "$100–200": ["PRICE_LEVEL_MODERATE", "PRICE_LEVEL_EXPENSIVE"],
    "$200 以上": ["PRICE_LEVEL_EXPENSIVE", "PRICE_LEVEL_VERY_EXPENSIVE"]
  };
  const wanted = map[state.budget] || [];
  return wanted.includes(priceLevel) ? 1 : -1;
}

function getTodayHours(weekdayDescriptions) {
  if (!Array.isArray(weekdayDescriptions) || !weekdayDescriptions.length) return "";
  // weekdayDescriptions from Google Places starts Monday=0 ... Sunday=6
  let hkDay;
  try {
    const wd = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Hong_Kong", weekday: "short" }).format(new Date());
    hkDay = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[wd];
  } catch {
    const d = new Date().getDay();
    hkDay = d === 0 ? 6 : d - 1;
  }
  const line = weekdayDescriptions[hkDay];
  if (!line) return "";
  const idx = line.indexOf(":");
  const idxFull = line.indexOf("：");
  const splitAt = idxFull >= 0 && (idx < 0 || idxFull < idx) ? idxFull : idx;
  const hours = (splitAt >= 0 ? line.slice(splitAt + 1).trim() : line.trim())
    .replace(/Open 24 hours/i, "24 小時營業")
    .replace(/^Closed$/i, "休息");
  return hours ? "今日 " + hours : "";
}

function formatHKTime(date) {
  try {
    const parts = new Intl.DateTimeFormat("zh-HK", {
      timeZone: "Asia/Hong_Kong",
      day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: true
    }).formatToParts(date);
    const get = t => (parts.find(p => p.type === t) || {}).value || "";
    return `${get("day")}/${get("month")} ${get("dayPeriod")}${get("hour")}:${get("minute")} 查好`;
  } catch {
    return "啱啱查好";
  }
}

function buildReason(p, isClosest) {
  const bits = [];
  if (isClosest && p.distMeters != null) {
    bits.push(`離你最近，行 ${p.walkMins} 分鐘左右就到`);
  } else if (p.distMeters != null) {
    bits.push(p.walkMins <= 8 ? `步行約 ${p.walkMins} 分鐘就到` : `距離約 ${formatDist(p.distMeters)}`);
  }
  if (p.openNow === true) bits.push("而家開緊");
  if (p.rating && p.rating >= 4.2) bits.push(`評分有 ${p.rating} 分（${p.reviews} 則評論）`);
  const peopleNote = state.people === "1 人獨食"
    ? `一個人食${p.category !== "餐廳" ? p.category : ""}都好方便`
    : `${state.people}聚餐都幾啱`;
  bits.push(peopleNote);
  return bits.join("，") + "。";
}

function randFloat() {
  if (window.crypto && window.crypto.getRandomValues) {
    const u = new Uint32Array(1);
    window.crypto.getRandomValues(u);
    return u[0] / 4294967296;
  }
  return Math.random();
}

function fisherYates(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(randFloat() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function placeFingerprint(p) {
  const cleanName = String((p && p.name) || "")
    .replace(/[\(（][^)）]{1,30}[\)）]/g, "")
    .toLowerCase()
    .replace(/[\s·．・\-_'"‘’“”()（）【】\[\]!?！？.,，。:：/\\|]+/g, "")
    .replace(/(?:香港店|旗艦店|分店|香港)$/, "");
  const latBin = p && p.lat != null ? Number(p.lat).toFixed(3) : "";
  const lngBin = p && p.lng != null ? Number(p.lng).toFixed(3) : "";
  return `${cleanName}|${latBin},${lngBin}`;
}

function placeUid(p) {
  const id = p && typeof p.id === "string" ? p.id.trim() : "";
  return id || placeFingerprint(p);
}

// Persistent anti-repetition state:
// 1) sessionShownIds / sessionShownFps: NEVER wiped on "重新搜尋", tracks EVERY shown restaurant (Hero + 全部選擇) in this session
// 2) memoryRecentIds / memoryRecentFps: mirrored to localStorage (cap 150) so Private Mode / storage failures still hard-exclude
const MAX_RECENT_SHOWN = 150;
const sessionShownIds = new Set();
const sessionShownFps = new Set();
let memoryRecentIds = (() => {
  const v = store.get("recentShownIds", []);
  return Array.isArray(v) ? v.filter(x => typeof x === "string" && x) : [];
})();
let memoryRecentFps = (() => {
  const v = store.get("recentShownFps", []);
  return Array.isArray(v) ? v.filter(x => typeof x === "string" && x) : [];
})();

function getRecentIdSet() { return new Set(memoryRecentIds); }
function getRecentFpSet() { return new Set(memoryRecentFps); }

function isPlaceInSession(p) {
  if (!p) return false;
  return sessionShownIds.has(placeUid(p)) || sessionShownFps.has(placeFingerprint(p));
}

function isPlaceInRecent(p) {
  if (!p) return false;
  return getRecentIdSet().has(placeUid(p)) || getRecentFpSet().has(placeFingerprint(p));
}

function isPlaceExcluded(p) {
  return isPlaceInSession(p) || isPlaceInRecent(p);
}

function markPlacesShown(places) {
  if (!Array.isArray(places) || !places.length) return;
  for (const p of places) {
    if (!p) continue;
    const uid = placeUid(p);
    const fp = placeFingerprint(p);
    if (uid) {
      sessionShownIds.add(uid);
      memoryRecentIds = [uid, ...memoryRecentIds.filter(x => x !== uid)].slice(0, MAX_RECENT_SHOWN);
    }
    if (fp) {
      sessionShownFps.add(fp);
      memoryRecentFps = [fp, ...memoryRecentFps.filter(x => x !== fp)].slice(0, MAX_RECENT_SHOWN);
    }
  }
  store.set("recentShownIds", memoryRecentIds);
  store.set("recentShownFps", memoryRecentFps);
}

function clearPoolFromHistory(poolPlaces, keepPlace, clearSession) {
  const poolUids = new Set();
  const poolFps = new Set();
  for (const p of poolPlaces) {
    if (!p) continue;
    poolUids.add(placeUid(p));
    poolFps.add(placeFingerprint(p));
  }
  const keepUid = keepPlace ? placeUid(keepPlace) : "";
  const keepFp = keepPlace ? placeFingerprint(keepPlace) : "";
  if (keepUid) poolUids.delete(keepUid);
  if (keepFp) poolFps.delete(keepFp);

  if (clearSession) {
    for (const u of poolUids) sessionShownIds.delete(u);
    for (const f of poolFps) sessionShownFps.delete(f);
  }
  memoryRecentIds = memoryRecentIds.filter(u => !poolUids.has(u));
  memoryRecentFps = memoryRecentFps.filter(f => !poolFps.has(f));
  store.set("recentShownIds", memoryRecentIds);
  store.set("recentShownFps", memoryRecentFps);
}

function clearAllShownHistory() {
  sessionShownIds.clear();
  sessionShownFps.clear();
  memoryRecentIds = [];
  memoryRecentFps = [];
  store.set("recentShownIds", []);
  store.set("recentShownFps", []);
}

function getAllExcludedKeys() {
  return [...new Set([...sessionShownIds, ...sessionShownFps, ...memoryRecentIds, ...memoryRecentFps])].slice(0, 300);
}

// Pure unbiased crypto random draw (NO rating/review/distance bias so top chains never dominate)
function cryptoPickOne(candidates, prevCategory) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  if (prevCategory) {
    const diffCat = candidates.filter(p => p.category && p.category !== prevCategory);
    if (diffCat.length > 0 && randFloat() < 0.75) {
      return fisherYates(diffCat)[0];
    }
  }
  return fisherYates(candidates)[0];
}

function normalizePlaces(rawList, originLat, originLng, fallbackArea) {
  const excludes = [...state.exclude].map(s => s.toLowerCase());
  const dedupByUid = new Map();
  const dedupByFp = new Set();
  for (const raw of rawList) {
    if (!raw || !raw.name) continue;
    const distMeters = (raw.lat != null && raw.lng != null)
      ? distanceMeters(originLat, originLng, raw.lat, raw.lng) : null;
    const walkMins = distMeters != null ? Math.max(1, Math.round(distMeters / 75)) : null;
    const near = (raw.lat != null && raw.lng != null) ? findNearestArea(raw.lat, raw.lng) : null;
    const areaLabel = (near && near.distMeters <= 3500) ? near.area.name : (fallbackArea || "");
    const priceMatch = budgetMatches(raw.priceLevel);
    const hasCJK = /[\u4e00-\u9fff]/.test(raw.name || "");
    const fitScore =
      (raw.openNow === true ? 25 : 0) +
      (raw.rating ? raw.rating * 10 : 35) +
      Math.min(15, Math.log10((raw.reviews || 0) + 1) * 5) +
      (distMeters != null ? Math.max(0, 30 - distMeters / 60) : 0) +
      priceMatch * 12 +
      (hasCJK ? 4 : 0);
    const p = {
      ...raw,
      price: PRICE_SYMBOL[raw.priceLevel] || "",
      distMeters,
      walkMins,
      areaLabel,
      todayHours: getTodayHours(raw.weekdayDescriptions),
      fitScore
    };
    if (state.openNow && p.openNow === false) continue;
    if (state.rating && (p.rating || 0) < state.rating) continue;
    if (excludes.length) {
      const hay = (p.name + " " + p.category + " " + p.address).toLowerCase();
      if (excludes.some(ex => hay.includes(ex))) continue;
    }
    const uid = placeUid(p);
    const fp = placeFingerprint(p);
    if (!dedupByUid.has(uid) && !dedupByFp.has(fp)) {
      dedupByUid.set(uid, p);
      dedupByFp.add(fp);
    }
  }

  const allValid = [...dedupByUid.values()];
  // Strictly respect user's chosen walking distance first
  const withinStrict = allValid.filter(p => p.distMeters == null || p.distMeters <= state.radius);
  if (withinStrict.length >= Math.min(state.count, 3) || withinStrict.length === allValid.length) {
    return { places: withinStrict, radiusExpandedTo: 0 };
  }
  // Only widen if strict radius had too few matches, and explicitly report the expanded radius
  const relaxedLimit = Math.round(state.radius * 1.5);
  const withinRelaxed = allValid.filter(p => p.distMeters == null || p.distMeters <= relaxedLimit);
  return {
    places: withinRelaxed.length ? withinRelaxed : withinStrict,
    radiusExpandedTo: withinRelaxed.length > withinStrict.length ? relaxedLimit : 0
  };
}

function mergeNormalizedPools(existingList, freshList) {
  const byUid = new Map();
  const seenFp = new Set();
  for (const p of [...freshList, ...existingList]) {
    const uid = placeUid(p);
    const fp = placeFingerprint(p);
    if (byUid.has(uid) || seenFp.has(fp)) continue;
    byUid.set(uid, p);
    seenFp.add(fp);
  }
  return fisherYates([...byUid.values()]);
}

const usedSlicesByScope = new Map(); // scopeKey -> Set<string>

async function fetchPlacesFromBackend(lat, lng, placeName, scopeKey, isRefetch) {
  const selectedCuisines = [...state.cuisine].filter(c => c !== "乜都得");
  const nonce = Math.floor(randFloat() * 1e9).toString(36) + "-" + Date.now().toString(36);
  const usedSet = usedSlicesByScope.get(scopeKey) || new Set();
  const resp = await fetch("/api/places/search?nonce=" + enc(nonce), {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: placesQueryText(placeName),
      placeName,
      cuisines: selectedCuisines,
      lat, lng,
      radiusMeters: state.radius,
      openNow: state.openNow,
      includePhotos: state.images,
      excludeIds: getAllExcludedKeys(),
      usedSlices: [...usedSet],
      isRefetch: Boolean(isRefetch),
      nonce
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `Google Places API 錯誤（HTTP ${resp.status}）`);
    err.status = resp.status;
    throw err;
  }
  if (Array.isArray(data.usedSlices) && data.usedSlices.length) {
    for (const s of data.usedSlices) usedSet.add(s);
    usedSlicesByScope.set(scopeKey, usedSet);
  }
  return data.places || [];
}

async function fetchPlacesDirect(lat, lng, placeName) {
  const fields = [
    "places.id", "places.displayName", "places.primaryTypeDisplayName",
    "places.formattedAddress", "places.nationalPhoneNumber", "places.rating",
    "places.userRatingCount", "places.priceLevel", "places.currentOpeningHours.openNow",
    "places.currentOpeningHours.weekdayDescriptions", "places.location", "places.googleMapsUri"
  ];
  if (state.images) fields.push("places.photos");
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "X-Goog-Api-Key": API_KEY,
      "X-Goog-FieldMask": fields.join(",")
    },
    body: JSON.stringify({
      textQuery: placesQueryText(placeName), languageCode: "zh-HK", regionCode: "HK",
      pageSize: 20,
      locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius: state.radius } },
      ...(state.openNow ? { openNow: true } : {})
    })
  });
  if (!res.ok) throw new Error("Google Places API 回覆 " + res.status + "，檢查 key 限制／配額。");
  const data = await res.json();
  return (data.places || []).map(p => ({
    id: p.id || "",
    name: (p.displayName && p.displayName.text) || "",
    category: (p.primaryTypeDisplayName && p.primaryTypeDisplayName.text) || "餐廳",
    address: p.formattedAddress || "",
    phone: p.nationalPhoneNumber || "",
    rating: typeof p.rating === "number" ? p.rating : null,
    reviews: typeof p.userRatingCount === "number" ? p.userRatingCount : 0,
    priceLevel: p.priceLevel || "",
    openNow: p.currentOpeningHours ? p.currentOpeningHours.openNow : null,
    weekdayDescriptions: (p.currentOpeningHours && p.currentOpeningHours.weekdayDescriptions) || [],
    lat: p.location ? p.location.latitude : null,
    lng: p.location ? p.location.longitude : null,
    googleMapsUri: p.googleMapsUri || "",
    directPhotoUrl: state.images && p.photos && p.photos[0]
      ? "https://places.googleapis.com/v1/" + p.photos[0].name + "/media?maxWidthPx=800&key=" + API_KEY : ""
  }));
}

const socialCache = new Map(); // key -> payload
const socialInFlight = new Map(); // key -> Promise

function socialKey(p) {
  return `${(p.name || "").trim().toLowerCase()}|${(p.areaLabel || "").trim().toLowerCase()}`;
}

function fetchSocialForPlace(p) {
  const key = socialKey(p);
  if (socialCache.has(key)) return Promise.resolve(socialCache.get(key));
  if (socialInFlight.has(key)) return socialInFlight.get(key);
  const prom = fetch("/api/social/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: p.name, area: p.areaLabel || "" })
  })
    .then(resp => resp.ok ? resp.json() : { found: false, items: [] })
    .catch(() => ({ found: false, items: [] }))
    .then(data => {
      const normalized = (data && Array.isArray(data.items) && data.items.length > 0)
        ? data : { found: false, items: [] };
      socialCache.set(key, normalized);
      return normalized;
    })
    .finally(() => { socialInFlight.delete(key); });
  socialInFlight.set(key, prom);
  return prom;
}

function socialPanelContentHTML(data) {
  if (!data || !data.found || !Array.isArray(data.items) || !data.items.length) return "";
  const sentChip = data.sentimentSummary
    ? `<span class="social-chip ${esc(data.sentimentSummary.tag)}">${esc(data.sentimentSummary.label)}</span>` : "";
  const itemsHTML = data.items.map(it => {
    const platLabel = it.platform === "threads"
      ? `🧵 Threads${it.handle ? " " + it.handle : ""}`
      : (it.kind === "Reel" ? "🎬 IG Reel" : "📸 IG Post");
    const sentBadge = it.sentiment
      ? `<span class="social-chip ${esc(it.sentiment.tag)}">${esc(it.sentiment.label)}</span>` : "";
    return `<div class="social-item">` +
      `<div class="social-item-top">` +
        `<span class="social-plat">${esc(platLabel)}</span>` +
        sentBadge +
      `</div>` +
      `<a class="social-item-title" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)} ↗</a>` +
      (it.snippet ? `<p class="social-item-snip">${esc(it.snippet)}</p>` : "") +
    `</div>`;
  }).join("");

  return `<div class="social-head">` +
      `<span class="social-title">🧵 Threads · 📸 IG 食評</span>` +
      `<span class="social-badges"><span class="social-chip found">搵到 ${data.items.length} 篇</span>${sentChip}</span>` +
    `</div>` +
    `<div class="social-items">${itemsHTML}</div>`;
}

function hydrateSocialPanels(container) {
  if (!state.social) return; // Truly skip all /api/social/search requests when toggle is OFF
  container.querySelectorAll(".social-slot[data-social-key]").forEach(slot => {
    const name = slot.dataset.socialName || "";
    const area = slot.dataset.socialArea || "";
    const key = slot.dataset.socialKey || "";
    const render = data => {
      if (!slot.isConnected) return;
      const html = socialPanelContentHTML(data);
      if (!html) {
        // Strictly hide entire Threads/IG section when zero real mentions are found
        slot.remove();
        return;
      }
      slot.hidden = false;
      slot.className = "social-panel results-fade";
      slot.innerHTML = html;
    };
    if (socialCache.has(key)) {
      render(socialCache.get(key));
      return;
    }
    fetchSocialForPlace({ name, areaLabel: area }).then(render);
  });
}

function pickCardHTML(p, isHero, isClosest) {
  const statusPill = p.openNow === true
    ? '<span class="status-pill open">開緊</span>'
    : p.openNow === false
      ? '<span class="status-pill closed">已休息</span>' : "";
  const photoSrc = state.images
    ? (p.photoName ? `/api/places/photo?name=${enc(p.photoName)}` : (p.directPhotoUrl || ""))
    : "";
  const img = photoSrc ? `<img class="pick-photo" src="${esc(photoSrc)}" alt="${esc(p.name)} 圖片" loading="lazy">` : "";
  const baseMeta = [
    p.category,
    p.areaLabel,
    p.distMeters != null ? formatDist(p.distMeters) : "",
    p.walkMins != null ? `步行約 ${p.walkMins} 分鐘` : ""
  ].filter(Boolean).map(esc).join(" · ");
  const ratingChip = p.rating
    ? `<span class="rating-chip">★ ${esc(p.rating)}${p.reviews ? " (" + esc(p.reviews.toLocaleString("en-US")) + ")" : ""}</span>` : "";
  const priceChip = p.price ? `<span class="price-chip">${esc(p.price)}</span>` : "";
  const addrLine = [p.address, p.todayHours].filter(Boolean).map(esc).join(" · ");

  const sKey = socialKey(p);
  const prevSocial = state.social;
  // Never show bare generic Threads/IG search links on live restaurant cards
  state.social = false;
  const links = renderLinksHTML(buildLinks({
    restaurantName: p.name,
    textArea: p.areaLabel || "",
    address: p.address || "",
    lat: p.lat, lng: p.lng,
    googleMapsUri: p.googleMapsUri,
    phone: p.phone
  }));
  state.social = prevSocial;

  let socialSlotHTML = "";
  if (state.social) {
    const cachedSocial = socialCache.get(sKey);
    if (cachedSocial) {
      const content = socialPanelContentHTML(cachedSocial);
      if (content) socialSlotHTML = `<div class="social-panel">${content}</div>`;
    } else {
      // Invisible slot until real posts/reels are confirmed (removed completely if 0 found)
      socialSlotHTML = `<div class="social-slot" data-social-key="${esc(sKey)}" data-social-name="${esc(p.name)}" data-social-area="${esc(p.areaLabel || "")}" hidden></div>`;
    }
  }

  return `<article class="pick-card${isHero ? " hero" : ""}">` +
    img +
    `<div class="pick-top"><h3 class="pick-name">${esc(p.name)}</h3>${statusPill}</div>` +
    `<div class="pick-meta">${baseMeta ? `<span>${baseMeta}</span>` : ""}${ratingChip}${priceChip}</div>` +
    `<p class="pick-reason">${esc(buildReason(p, isClosest))}</p>` +
    (addrLine ? `<p class="pick-addr">${addrLine}</p>` : "") +
    `<div class="links">${links}</div>` +
    socialSlotHTML +
  `</article>`;
}

function drawNextBatch(searchState) {
  const { allPlaces, hero } = searchState;
  const currentHeroUid = hero ? placeUid(hero) : "";
  const currentHeroFp = hero ? placeFingerprint(hero) : "";
  const prevCategory = hero ? hero.category : "";

  const isSameHero = p =>
    (currentHeroUid && placeUid(p) === currentHeroUid) ||
    (currentHeroFp && placeFingerprint(p) === currentHeroFp);

  // HARD EXCLUSION: exclude EVERY restaurant already shown in this session (Hero + 全部選擇) AND in localStorage recent
  let eligible = allPlaces.filter(p => !isPlaceExcluded(p));
  let cycleResetMsg = "";

  if (!eligible.length && allPlaces.length > 0) {
    const notInSession = allPlaces.filter(p => !isPlaceInSession(p));
    if (notInSession.length > 0) {
      clearPoolFromHistory(allPlaces, null, false);
      eligible = allPlaces.filter(p => !isPlaceInSession(p));
      cycleResetMsg = `🔄 呢個範圍連埋之前嘅紀錄已全部睇晒，已重置過往紀錄，繼續抽出今次未睇過嘅新選擇。`;
    } else {
      // Truly exhausted 100% of this candidate pool in this session — reset and explicitly tell the user
      clearPoolFromHistory(allPlaces, allPlaces.length > 1 ? hero : null, true);
      eligible = allPlaces.length > 1
        ? allPlaces.filter(p => !isSameHero(p))
        : [...allPlaces];
      cycleResetMsg = `🔄 呢個範圍嘅全部 ${allPlaces.length} 間候選餐廳已經抽晒！已重置已顯示紀錄並重新隨機循環。`;
    }
  }

  const excludedBeforeDraw = Math.max(0, allPlaces.length - eligible.length);
  const nextHero = cryptoPickOne(eligible, prevCategory) || allPlaces[0];
  const nextHeroUid = placeUid(nextHero);
  const nextHeroFp = placeFingerprint(nextHero);

  // Pick up to (state.count - 1) distinct-category unseen alternatives strictly from remaining eligible pool
  const remainingEligible = fisherYates(
    eligible.filter(p => placeUid(p) !== nextHeroUid && placeFingerprint(p) !== nextHeroFp)
  );
  const altTarget = Math.max(0, state.count - 1);
  const alts = [];
  const usedCats = new Set(nextHero && nextHero.category ? [nextHero.category] : []);
  for (const p of remainingEligible) {
    if (alts.length >= altTarget) break;
    if (!usedCats.has(p.category)) {
      alts.push(p);
      usedCats.add(p.category);
    }
  }
  for (const p of remainingEligible) {
    if (alts.length >= altTarget) break;
    if (!alts.includes(p)) alts.push(p);
  }

  const batch = [nextHero, ...alts];
  // HARD RECORD: mark BOTH Hero AND every restaurant in "全部選擇" as shown immediately!
  markPlacesShown(batch);

  const excludedAfterDraw = allPlaces.filter(p => isPlaceExcluded(p)).length;
  const remainingUnseen = Math.max(0, allPlaces.length - excludedAfterDraw);

  searchState.hero = nextHero;
  searchState.currentBatch = batch;
  searchState.alts = alts;
  searchState.cycleResetMsg = cycleResetMsg;
  searchState.excludedBeforeDraw = excludedBeforeDraw;
  searchState.excludedAfterDraw = excludedAfterDraw;
  searchState.remainingUnseen = remainingUnseen;
  searchState.drawCount = (searchState.drawCount || 0) + 1;
}

function renderLiveResults() {
  if (!lastSearch) return;
  const box = $("results");
  const { allPlaces, hero, currentBatch, alts, sort, meta, cycleResetMsg } = lastSearch;
  const minDist = Math.min(...allPlaces.map(p => p.distMeters != null ? p.distMeters : Infinity));

  let shownList;
  if (sort === "nearest") {
    if (currentBatch && currentBatch.length > 1) {
      shownList = [...currentBatch].sort((a, b) => (a.distMeters ?? 9e9) - (b.distMeters ?? 9e9));
    } else {
      shownList = [...allPlaces]
        .sort((a, b) => (a.distMeters ?? 9e9) - (b.distMeters ?? 9e9))
        .slice(0, Math.max(state.count, 1));
      markPlacesShown(shownList);
    }
  } else if (sort === "rating") {
    if (currentBatch && currentBatch.length > 1) {
      shownList = [...currentBatch].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.reviews ?? 0) - (a.reviews ?? 0));
    } else {
      shownList = [...allPlaces]
        .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.reviews ?? 0) - (a.reviews ?? 0))
        .slice(0, Math.max(state.count, 1));
      markPlacesShown(shownList);
    }
  } else {
    // "最啱": when count >= 2, show the other unseen picks so Hero isn't duplicated right above; when count === 1, show [hero]
    shownList = (alts && alts.length) ? alts : [hero];
  }

  // Recompute live exclusion stats in case sort revealed additional places
  const excludedInPool = allPlaces.filter(p => isPlaceExcluded(p)).length;
  const remainingUnseen = Math.max(0, allPlaces.length - excludedInPool);
  lastSearch.excludedAfterDraw = excludedInPool;
  lastSearch.remainingUnseen = remainingUnseen;

  const hasAnyPrice = [hero, ...shownList].some(p => p && p.price);
  const openCount = shownList.filter(p => p.openNow === true).length;
  const modeTag = (!state.images && !state.openrice && !state.social) ? "⚡ 快速版" : "🍽 完整版";
  const cuisineTxt = [...state.cuisine].join("／") || "乜都得";
  const distinctCats = new Set(allPlaces.map(p => p.category)).size;

  const whereText = meta.isGeo
    ? (meta.textArea ? `你而家喺${meta.textArea}附近` : "根據你目前嘅 GPS 位置")
    : `喺${meta.label}附近`;
  const radiusNote = meta.radiusExpandedTo
    ? `（原設定半徑內選擇較少，已放寬至 ${formatDist(meta.radiusExpandedTo)}）`
    : "";
  const summaryText =
    `${whereText}搵到 ${allPlaces.length} 間候選餐廳（涵蓋 ${distinctCats} 類菜式）${radiusNote}，` +
    `已硬性排除 ${excludedInPool} 間睇過嘅選擇（尚餘 ${remainingUnseen} 間未抽）${openCount === shownList.length ? "，而且全部開緊" : ""}，` +
    `${state.people === "1 人獨食" ? "一個人去食都方便" : state.people + "食都啱"}。` +
    (!hasAnyPrice ? "價錢方面今次未有可靠價位資料，所以冇估人均消費。" : "");

  const cycleResetBanner = cycleResetMsg
    ? `<div class="cycle-reset-banner" role="status">${esc(cycleResetMsg)}</div>`
    : "";

  const photoReloadNote = state.images && !meta.withPhotos
    ? '<p class="result-banner">🖼 已開啟「餐廳圖片」— 上次搜尋為咗慳流量冇預載相片，撳「重新搜尋」即會載入實景相片。</p>'
    : "";

  const rerollLabel = allPlaces.length <= 1
    ? "🎲 再搵其他餐廳"
    : remainingUnseen > 0
      ? `🎲 唔啱心水，再抽一間（尚餘 ${remainingUnseen}/${allPlaces.length} 間未睇）`
      : `🔄 全部 ${allPlaces.length} 間已抽晒，再抽重新循環`;

  box.innerHTML = `<div class="results-fade">` +
    `<div class="res-head"><h2>就食呢間啦</h2><span class="res-time">${esc(meta.timeText)}</span></div>` +
    `<p class="res-sub" id="poolStatsLine">${esc(meta.label)} · ${esc(cuisineTxt)} · ${state.count} 間 · ${modeTag} · 候選池 ${allPlaces.length} 間 · 已排除 ${excludedInPool} 間</p>` +
    `<div class="summary-note">${esc(summaryText)}</div>` +
    cycleResetBanner +
    photoReloadNote +
    pickCardHTML(hero, true, hero.distMeters === minDist) +
    `<div class="pick-actions">` +
      `<button type="button" class="pick-reroll" id="rerollBtn">${esc(rerollLabel)}</button>` +
      `<button type="button" class="pick-research" id="researchBtn">重新搜尋</button>` +
    `</div>` +
    `<div class="all-head">` +
      `<h3>全部選擇</h3>` +
      `<div class="sort-pills">` +
        `<button type="button" class="pill${sort === "best" ? " active" : ""}" data-sort="best">最啱</button>` +
        `<button type="button" class="pill${sort === "nearest" ? " active" : ""}" data-sort="nearest">最近</button>` +
        `<button type="button" class="pill${sort === "rating" ? " active" : ""}" data-sort="rating">最高分</button>` +
      `</div>` +
    `</div>` +
    shownList.map(p => pickCardHTML(p, false, p.distMeters === minDist)).join("") +
    `</div>`;

  $("rerollBtn").onclick = () => {
    if (allPlaces.length <= 1) { $("searchBtn").click(); return; }
    drawNextBatch(lastSearch);
    renderLiveResults();
    box.scrollIntoView({ behavior: "auto", block: "start" });
  };
  $("researchBtn").onclick = () => $("searchBtn").click();
  box.querySelectorAll("[data-sort]").forEach(btn => {
    btn.onclick = () => { lastSearch.sort = btn.dataset.sort; renderLiveResults(); };
  });
  hydrateSocialPanels(box);
  hydrateOpenRiceLinks(box);
}

function renderLinkFallbackCards(lat, lng, label, textArea, banner, alertMsg) {
  const box = $("results");
  const angles = [
    ["高評分", "最高評分"],
    ["人氣推薦", "最多人推薦"],
    ["", "就近精選"],
    ["抵食", "性價比抵食"],
    ["新開", "新開試新嘢"]
  ];
  const cuisineLabel = [...state.cuisine].filter(c => c !== "乜都得").join("／") || "餐廳";
  const cards = [];
  for (let i = 0; i < state.count; i++) {
    const [angleQuery, angleTitle] = angles[i % angles.length];
    const mapQ = queryText(state.locMode === "area" ? label : "", state.count > 1 ? angleQuery : "");
    cards.push(cardHTML({
      title: `${textArea ? textArea + "附近" : "你附近"} · ${cuisineLabel}${state.count > 1 ? "（" + angleTitle + "）" : ""}`,
      mapQuery: mapQ,
      textArea,
      lat, lng,
      address: `搜尋條件：${mapQ}` +
        (state.rating ? ` · ${state.rating} 分以上` : "") +
        (state.openNow ? "（入 Google Maps 記得開「營業中」）" : "")
    }));
  }
  const alertHTML = alertMsg ? `<div class="error" role="alert" style="margin-bottom:12px">${esc(alertMsg)}</div>` : "";
  box.innerHTML = alertHTML + `<div class="result-banner">${esc(banner)}</div>` + cards.join("") +
    '<p class="hint">Google Maps 連結已直接鎖定你嘅 GPS 座標／所選地區，唔使任何 API key。</p>';
}

function saveRecent(label) {
  const recent = store.get("recent", []);
  recent.unshift({ label, at: Date.now() });
  store.set("recent", recent.slice(0, 8)); renderRecent();
}
function renderRecent() {
  const recent = store.get("recent", []), el = $("recentPills");
  $("clearRecent").hidden = recent.length === 0 && sessionShownIds.size === 0 && memoryRecentIds.length === 0;
  el.innerHTML = recent.length ? "" : '<span class="hint">未有紀錄</span>';
  recent.forEach(r => { const s = document.createElement("span"); s.className = "tag"; s.textContent = r.label; el.appendChild(s); });
}
$("clearRecent").onclick = () => {
  if (confirm("真係清除全部最近搵過同已顯示餐廳紀錄？")) {
    store.set("recent", []);
    clearAllShownHistory();
    renderRecent();
    if (lastSearch) renderLiveResults();
  }
};

function currentScopeKey(lat, lng) {
  return [
    lat.toFixed(3), lng.toFixed(3), state.radius,
    [...state.cuisine].sort().join(","),
    [...state.exclude].sort().join(","),
    state.rating, state.budget, state.openNow ? "open" : "any", state.images ? "img" : "noimg"
  ].join("|");
}

$("searchBtn").onclick = async () => {
  const box = $("results");
  box.innerHTML = '<div class="loading-box">🍜 搵緊附近真實餐廳（擴大候選池並排除已睇過）…</div>';
  try {
    let lat, lng, label, textArea, banner;
    const radiusLabel = state.radius >= 1000 ? (state.radius / 1000) + " 公里" : state.radius + " 米";
    const isGeo = state.locMode === "geo";
    if (isGeo) {
      const coords = state.coords || await requestGeo();
      ({ lat, lng } = coords);
      const inHK = coords.nearest && coords.nearest.distMeters <= 4000;
      textArea = inHK ? coords.nearest.area.name : "";
      label = inHK ? `我附近（${textArea}）` : "我附近";
      banner = `📍 已用你嘅目前 GPS 定位搜尋（${inHK ? "約喺 " + textArea + " 附近 · " : ""}${lat.toFixed(4)}, ${lng.toFixed(4)} · 半徑 ${radiusLabel}）`;
    } else {
      if (!state.area) throw new Error("請先揀一個地區／港鐵站。");
      ({ name: label, lat, lng } = state.area);
      textArea = label;
      banner = `🚇 已用 ${label} 搜尋（半徑 ${radiusLabel}）`;
    }
    saveRecent(label + " · " + ([...state.cuisine].join("/") || "乜都得") + " · " + state.count + " 間");

    if (backendPlacesEnabled || API_KEY) {
      try {
        const scopeKey = currentScopeKey(lat, lng);
        const sameScopePrev = (lastSearch && lastSearch.scopeKey === scopeKey && Array.isArray(lastSearch.allPlaces))
          ? lastSearch.allPlaces : [];
        const raw = backendPlacesEnabled
          ? await fetchPlacesFromBackend(lat, lng, isGeo ? textArea : label, scopeKey, sameScopePrev.length > 0)
          : await fetchPlacesDirect(lat, lng, isGeo ? textArea : label);
        const { places: freshList, radiusExpandedTo } = normalizePlaces(raw, lat, lng, textArea);
        const combinedPool = sameScopePrev.length
          ? mergeNormalizedPools(sameScopePrev, freshList)
          : fisherYates(freshList);

        if (!combinedPool.length) {
          box.innerHTML = '<div class="error" role="alert">附近暫時搵唔到符合全部條件嘅餐廳，試下放寬步行距離、評分下限或者關咗「只睇開緊嘅」再試。</div>';
        } else {
          const prevHero = lastSearch && lastSearch.hero ? lastSearch.hero : null;
          lastSearch = {
            scopeKey,
            allPlaces: combinedPool,
            hero: prevHero,
            currentBatch: [],
            alts: [],
            cycleResetMsg: "",
            excludedBeforeDraw: 0,
            excludedAfterDraw: 0,
            remainingUnseen: combinedPool.length,
            drawCount: 0,
            sort: "best",
            meta: { isGeo, label, textArea, timeText: formatHKTime(new Date()), withPhotos: state.images, radiusExpandedTo }
          };
          drawNextBatch(lastSearch);
          renderLiveResults();
        }
      } catch (apiErr) {
        // Surface Places API error visibly in role="alert" (no automatic retries) + keep link fallback usable
        renderLinkFallbackCards(
          lat, lng, label, textArea, banner,
          `即時餐廳查詢暫時失敗（${apiErr.message}），已改用免 API key Google Maps 搜尋連結：`
        );
      }
    } else {
      renderLinkFallbackCards(lat, lng, label, textArea, banner, "");
    }
    box.scrollIntoView({ behavior: "auto", block: "start" });
  } catch (e) {
    const isGeoErr = e && typeof e === "object" && e.title;
    const msg = isGeoErr ? `${e.title}：${e.detail}` : (e && e.message ? e.message : "搜尋失敗，請再試一次。");
    box.innerHTML = `<div class="error" role="alert">${esc(msg)}` +
      `<div class="help-actions" style="margin-top:10px">` +
      `<button type="button" class="ghost accent" data-act="fallback">🚇 改揀地區／港鐵站</button>` +
      `<button type="button" class="ghost" data-act="retry">🔄 再試定位</button>` +
      `<button type="button" class="ghost" data-act="copy">📋 複製連結</button>` +
      `</div></div>`;
    wireHelpActions(box);
    if (isGeoErr) $("geoHelp").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
};

renderEnvBanner();
tagPills("cuisine"); tagPills("exclude"); syncToggles(); refreshHints(); renderRecent();
