"use strict";
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem("yszmh:" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("yszmh:" + k, JSON.stringify(v)); } catch {} }
};

// District / MTR list with approximate coordinates (for Places bias + map links)
const AREAS = [
  ["鑽石山",22.340,114.201],["黃大仙",22.342,114.193],["九龍灣",22.323,114.209],["觀塘",22.313,114.226],
  ["旺角",22.319,114.169],["太子",22.325,114.168],["油麻地",22.313,114.170],["佐敦",22.305,114.172],
  ["尖沙咀",22.298,114.172],["紅磡",22.303,114.182],["何文田",22.310,114.182],["九龍塘",22.337,114.176],
  ["深水埗",22.331,114.162],["長沙灣",22.336,114.155],["荔枝角",22.338,114.148],["美孚",22.338,114.138],
  ["新蒲崗",22.337,114.196],["土瓜灣",22.317,114.188],["啟德",22.324,114.195],["將軍澳",22.308,114.261],
  ["調景嶺",22.307,114.251],["坑口",22.315,114.264],["寶琳",22.322,114.258],["油塘",22.297,114.237],
  ["中環",22.282,114.158],["上環",22.286,114.151],["灣仔",22.277,114.173],["銅鑼灣",22.280,114.185],
  ["天后",22.282,114.192],["炮台山",22.288,114.193],["北角",22.291,114.200],["鰂魚涌",22.287,114.209],
  ["太古",22.285,114.217],["西灣河",22.281,114.222],["筲箕灣",22.279,114.229],["柴灣",22.265,114.237],
  ["香港仔",22.249,114.154],["黃竹坑",22.248,114.168],["金鐘",22.279,114.165],["西營盤",22.286,114.142],
  ["堅尼地城",22.282,114.129],["沙田",22.382,114.188],["大圍",22.373,114.178],["火炭",22.395,114.198],
  ["馬鞍山",22.425,114.231],["大埔",22.445,114.164],["粉嶺",22.492,114.139],["上水",22.501,114.128],
  ["元朗",22.445,114.035],["天水圍",22.448,114.004],["屯門",22.394,113.973],["荃灣",22.371,114.118],
  ["葵芳",22.357,114.127],["葵興",22.363,114.131],["青衣",22.359,114.107],["東涌",22.289,113.941]
];
const DEFAULTS = {
  cuisine: ["乜都得","茶餐廳","日本菜","韓國菜","泰國菜","西餐","中菜","粉麵","壽司","燒肉","火鍋","甜品","咖啡"],
  exclude: ["牛肉","海鮮","辣","炸嘢","麵食","飯類","火鍋","快餐店"]
};
const state = {
  locMode: "geo", coords: null, area: AREAS[0],
  radius: store.get("radius", 1000),
  cuisine: new Set(), exclude: new Set(),
  people: "1 人獨食", budget: "不限", rating: 0, openNow: true,
  count: store.get("count", 1),
  images: store.get("images", false), openrice: store.get("openrice", false), social: store.get("social", false),
  presets: store.get("presets", JSON.parse(JSON.stringify(DEFAULTS)))
};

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
    b.onclick = () => { state[kind].has(t) ? state[kind].delete(t) : state[kind].add(t); tagPills(kind); };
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

// Location
$("modeGeo").onclick = () => setLocMode("geo");
$("modeArea").onclick = () => setLocMode("area");
function setLocMode(m) {
  state.locMode = m;
  $("modeGeo").classList.toggle("active", m === "geo");
  $("modeArea").classList.toggle("active", m === "area");
  $("geoBox").hidden = m !== "geo"; $("areaBox").hidden = m !== "area";
  $("locHint").textContent = m === "geo" ? "用手機即時位置搜尋" : "揀地區／港鐵站搜尋";
}
AREAS.forEach((a, i) => { const o = document.createElement("option"); o.value = i; o.textContent = a[0]; $("areaSelect").appendChild(o); });
$("areaSelect").onchange = e => state.area = AREAS[+e.target.value];

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("呢部機／瀏覽器唔支援定位，請改揀地區／港鐵站。"));
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      err => reject(new Error(
        err.code === 1 ? "定位權限俾瀏覽器封咗。iPhone Safari：設定 → 私隱與保安 → 定位服務 → Safari 網站 → 使用 App 期間；Android Chrome：網址列鎖頭 → 權限 → 位置 → 允許。喺 WhatsApp／IG 入面開嘅話，請用 Safari／Chrome 直接開連結。或者改揀地區／港鐵站。"
        : "定唔到位置（可能訊號弱），再試一次或者改揀地區／港鐵站。")),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
$("getGeo").onclick = async () => {
  $("geoStatus").textContent = "定位緊…";
  try { state.coords = await getPosition(); $("geoStatus").textContent = "定位成功 ✓（" + state.coords.lat.toFixed(4) + ", " + state.coords.lng.toFixed(4) + "）"; }
  catch (e) { $("geoStatus").textContent = e.message; }
};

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
  const on = [state.images && "圖片", state.openrice && "OpenRice 食評", state.social && "Threads／IG 食評"].filter(Boolean);
  $("modeFull").classList.toggle("active", on.length === 3);
  $("modeFast").classList.toggle("active", on.length === 0);
  $("modeHint").textContent = on.length ? "會查：" + on.join("、") + "；唔查嘅唔會拖慢你。" : "⚡ 快速模式：淨係用 Google Maps 做底，最快有結果。";
  refreshHints();
}
$("tglImages").onclick = () => { state.images = !state.images; syncToggles(); };
$("tglOpenRice").onclick = () => { state.openrice = !state.openrice; syncToggles(); };
$("tglSocial").onclick = () => { state.social = !state.social; syncToggles(); };
$("modeFull").onclick = () => { state.images = state.openrice = state.social = true; syncToggles(); };
$("modeFast").onclick = () => { state.images = state.openrice = state.social = false; syncToggles(); };

function refreshHints() {
  $("radiusHint").textContent = "搜尋半徑 " + (state.radius >= 1000 ? state.radius / 1000 + " 公里" : state.radius + " 米");
  $("countHint").textContent = state.count === 1 ? "只搵最啱嗰 1 間，最快有得食。" : "出 " + state.count + " 間，有得揀。";
  $("searchHint").textContent = "出 " + state.count + " 間" + (!state.images && !state.openrice && !state.social ? "，⚡ 快速模式" : "");
}
const API_KEY = (window.CONFIG && window.CONFIG.GOOGLE_PLACES_API_KEY || "").trim();
$("apiNote").textContent = API_KEY
  ? "已接 Google Places API：會喺頁內直接出餐廳、評分同相（圖片開關控制）。"
  : "而家係搜尋連結模式（冇 API key、唔使錢）：撳掣會開 Google Maps 搜尋結果俾你揀。要頁內直接出餐廳名／評分／相，喺 config.js 加 Google Places API key（見 README）。";

// Search-link builders
const enc = encodeURIComponent;
function queryText(placeName) {
  const cuisine = [...state.cuisine].filter(c => c !== "乜都得").join(" ");
  const excl = [...state.exclude].map(x => "-" + x).join(" ");
  return [cuisine || "餐廳", placeName, state.budget !== "不限" ? state.budget : "", excl].filter(Boolean).join(" ");
}
function linksFor(name, placeName, lat, lng) {
  const q = name ? name + " " + placeName : queryText(placeName);
  const links = [
    ["🧭 Google Maps", "https://www.google.com/maps/search/?api=1&query=" + enc(q) + (lat ? "&center=" + lat + "," + lng : "")]
  ];
  if (state.openrice) links.push(["🍚 OpenRice", "https://www.openrice.com/zh/hongkong/restaurants?what=" + enc(name || queryText(placeName))]);
  if (state.social) {
    links.push(["🧵 Threads", "https://www.threads.net/search?q=" + enc((name || placeName) + " 餐廳 推薦")]);
    links.push(["📸 IG", "https://www.instagram.com/explore/search/keyword/?q=" + enc((name || placeName) + " 美食")]);
  }
  return links;
}
function cardHTML(r) {
  const links = linksFor(r.name, r.place, r.lat, r.lng)
    .map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join("");
  const img = state.images && r.photo ? `<img src="${r.photo}" alt="${r.name} 圖片預覽" loading="lazy">` : "";
  const meta = [r.rating ? "⭐ " + r.rating + (r.reviews ? " (" + r.reviews + " 則評論)" : "") : "",
    r.price || "", r.address || "", r.open === true ? "營業中" : r.open === false ? "已休息" : ""].filter(Boolean).join(" · ");
  return `<article class="result">${img}<h3>${r.name}</h3><div>${meta}</div><div class="links">${links}</div></article>`;
}

async function placesSearch(lat, lng, placeName) {
  const body = {
    textQuery: queryText(placeName), languageCode: "zh-HK", regionCode: "HK",
    maxResultCount: Math.min(20, Math.max(state.count * 3, 10)),
    locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius: state.radius } },
    openNow: state.openNow || undefined
  };
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "X-Goog-Api-Key": API_KEY,
      "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.priceLevel,places.currentOpeningHours.openNow,places.location,places.photos,places.types"
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error("Google Places API 回覆 " + res.status + "，檢查 key 限制／配額，或者用搜尋連結模式。");
  const data = await res.json();
  let list = (data.places || []).map(p => ({
    name: p.displayName && p.displayName.text, address: p.formattedAddress,
    rating: p.rating, reviews: p.userRatingCount,
    price: { PRICE_LEVEL_INEXPENSIVE: "$", PRICE_LEVEL_MODERATE: "$$", PRICE_LEVEL_EXPENSIVE: "$$$", PRICE_LEVEL_VERY_EXPENSIVE: "$$$$" }[p.priceLevel] || "",
    open: p.currentOpeningHours && p.currentOpeningHours.openNow,
    lat: p.location && p.location.latitude, lng: p.location && p.location.longitude,
    photo: state.images && p.photos && p.photos[0]
      ? "https://places.googleapis.com/v1/" + p.photos[0].name + "/media?maxWidthPx=800&key=" + API_KEY : "",
    place: placeName
  })).filter(r => r.name && (!state.rating || (r.rating || 0) >= state.rating));
  // shuffle, then take requested count (random pick feel)
  list.sort(() => Math.random() - 0.5);
  return list.slice(0, state.count);
}

function saveRecent(label) {
  const recent = store.get("recent", []);
  recent.unshift({ label, at: Date.now() });
  store.set("recent", recent.slice(0, 8)); renderRecent();
}
function renderRecent() {
  const recent = store.get("recent", []), el = $("recentPills");
  $("clearRecent").hidden = recent.length === 0;
  el.innerHTML = recent.length ? "" : '<span class="hint">未有紀錄</span>';
  recent.forEach(r => { const s = document.createElement("span"); s.className = "tag"; s.textContent = r.label; el.appendChild(s); });
}
$("clearRecent").onclick = () => { if (confirm("真係清除全部最近搵過紀錄？")) { store.set("recent", []); renderRecent(); } };

$("searchBtn").onclick = async () => {
  const box = $("results");
  box.innerHTML = '<p class="hint center">🍜 搵緊餐廳…</p>';
  try {
    let lat, lng, placeName;
    if (state.locMode === "geo") {
      if (!state.coords) state.coords = await getPosition();
      ({ lat, lng } = state.coords); placeName = "我附近";
      $("geoStatus").textContent = "定位成功 ✓";
    } else {
      [placeName, lat, lng] = state.area;
    }
    saveRecent(placeName + " · " + ([...state.cuisine].join("/") || "乜都得") + " · " + state.count + " 間");
    if (API_KEY) {
      const list = await placesSearch(lat, lng, placeName === "我附近" ? "" : placeName);
      box.innerHTML = list.length ? list.map(cardHTML).join("")
        : '<div class="error">搵唔到符合條件嘅餐廳，放寬距離／評分再試。</div>';
    } else {
      // Search-link mode: one card per requested slot, each a tailored search.
      const angles = ["最高評分", "最多人推薦", "就近", "抵食", "新開"];
      const cards = [];
      for (let i = 0; i < state.count; i++) {
        cards.push(cardHTML({
          name: (placeName === "我附近" ? "附近" : placeName) + "餐廳搜尋" + (state.count > 1 ? "（" + angles[i] + "）" : ""),
          place: placeName === "我附近" ? "" : placeName, lat, lng,
          address: "撳 Google Maps 睇即時餐廳、評分、價位同營業時間" +
            (state.openNow ? "（記得開「營業中」篩選）" : "")
        }));
      }
      box.innerHTML = cards.join("") +
        '<p class="hint">想喺呢頁直接見到餐廳名同相？加 Google Places API key（README 有步驟）。</p>';
    }
    box.scrollIntoView({ behavior: "smooth" });
  } catch (e) {
    box.innerHTML = '<div class="error">' + e.message +
      '<div class="links"><a href="#" id="fallbackArea">改揀地區／港鐵站</a></div></div>';
    const f = $("fallbackArea");
    if (f) f.onclick = ev => { ev.preventDefault(); setLocMode("area"); $("areaSelect").focus(); };
  }
};

tagPills("cuisine"); tagPills("exclude"); syncToggles(); refreshHints(); renderRecent();
