"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Load local .env if present (excluded from Cloud Run uploads via .gcloudignore)
try {
  if (typeof process.loadEnvFile === "function") {
    process.loadEnvFile(path.join(__dirname, ".env"));
  }
} catch (err) {
  if (!err || err.code !== "ENOENT") throw err;
}

const PORT = parseInt(process.env.PORT, 10) || 8080;
const HOST = process.env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";
const ROOT = __dirname;
const PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]{1,256}\/photos\/[A-Za-z0-9_-]{1,512}$/;
const VALID_PRICE_LEVELS = new Set([
  "PRICE_LEVEL_INEXPENSIVE",
  "PRICE_LEVEL_MODERATE",
  "PRICE_LEVEL_EXPENSIVE",
  "PRICE_LEVEL_VERY_EXPENSIVE"
]);

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#d94e28"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-size="36">🍜</text></svg>`;

const PUBLIC_FILES = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", type: "text/css; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "application/javascript; charset=utf-8" }],
  ["/config.js", { file: "config.js", type: "application/javascript; charset=utf-8" }]
]);

// In-memory TTL cache for social search (30 min TTL, max 400 entries) to conserve free daily quota
const SOCIAL_CACHE = new Map();
const SOCIAL_CACHE_TTL = 30 * 60 * 1000;

const POSITIVE_CUES = [
  "好食", "超好食", "好好食", "好好味", "好味", "好吃", "必試", "必食", "推薦", "推介",
  "大推", "力推", "高質", "抵食", "回頭", "再訪", "超正", "好正", "冇伏", "值得",
  "最鍾意", "人氣", "好飲", "唔錯", "驚喜", "滿意", "性價比高", "閉眼衝"
];
const NEGATIVE_CUES = [
  "中伏", "好伏", "伏爆", "大伏", "伏店", "伏到", "唔推薦", "不推薦", "難食",
  "唔好食", "踩雷", "避雷", "雷店", "黑店", "唔值", "好失望", "永不錄用",
  "唔會再幫襯", "唔會再食", "極伏", "超級伏"
];

const HK_PLACE_WORDS = new Set([
  "香港", "九龍", "港島", "新界", "旺角", "尖沙咀", "銅鑼灣", "中環", "灣仔", "佐敦",
  "觀塘", "沙田", "荃灣", "元朗", "屯門", "太古", "北角", "將軍澳", "九龍灣", "深水埗",
  "紅磡", "大埔", "上環", "太子", "油麻地", "金鐘", "天后", "鰂魚涌", "西灣河", "筲箕灣",
  "柴灣", "西營盤", "堅尼地城", "香港仔", "黃竹坑", "大圍", "馬鞍山", "粉嶺", "上水", "天水圍",
  "葵芳", "青衣", "東涌", "啟德", "土瓜灣", "新蒲崗", "黃大仙", "鑽石山", "長沙灣", "荔枝角", "美孚"
]);

function classifyHkSentiment(text) {
  const s = String(text || "");
  if (!s.trim()) return null;
  let pos = 0, neg = 0;
  for (const w of POSITIVE_CUES) if (s.includes(w)) pos++;
  for (const w of NEGATIVE_CUES) if (s.includes(w)) neg++;
  // Prevent "冇伏" from counting negatively
  if (s.includes("冇伏") && neg > 0 && !s.includes("中伏")) neg = Math.max(0, neg - 1);
  if (neg > 0 && neg >= pos) return { tag: "avoid", label: "⚠️ 伏（唔推薦）" };
  if (pos > 0 && neg === 0) return { tag: "recommended", label: "👍 推薦" };
  if (pos > 0 && neg > 0) return { tag: "mixed", label: "⚖️ 評價參半" };
  return null; // Only tag when real content actually supports a judgment
}

function extractCoreName(name) {
  let s = String(name || "")
    .replace(/[\(（][^)）]{1,30}[\)）]/g, " ")
    .replace(/\s+(?:尖沙咀|旺角|銅鑼灣|中環|灣仔|佐敦|觀塘|沙田|荃灣|元朗|屯門|太古|北角|將軍澳|九龍灣|深水埗|紅磡|大埔|上環|香港)(?:分店|旗艦店|店)?(?:\s+|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) s = String(name || "").trim();
  // If name has a CJK brand followed by long English translation, prefer the CJK brand for HK IG/Threads search
  const cjkPrefix = s.match(/^([\u4e00-\u9fff][\u4e00-\u9fff0-9·．・&\s]{1,18}?)(?:\s+[A-Za-z]{3,}|[·．・]\s*(?:尖沙咀|旺角|銅鑼灣|灣仔|中環|香港))/);
  if (cjkPrefix && cjkPrefix[1].trim().length >= 2) {
    return cjkPrefix[1].trim();
  }
  return s;
}

function normalizeMatchText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[\s·．・\-_'"‘’“”()（）【】\[\]!?！？.,，。:：/\\|]+/g, "");
}

function matchesRestaurant(coreName, fullName, area, title, snippet, url) {
  const rawCombined = `${title} ${snippet} ${decodeURIComponentSafe(url)}`;
  const hay = normalizeMatchText(rawCombined);
  if (!hay || /^instagram$|^logininstagram$/.test(hay)) return false;

  // If the restaurant brand is pure ASCII (e.g., "Zinger"), require Hong Kong / district context to avoid overseas false matches
  const isPureAscii = !/[\u4e00-\u9fff]/.test(coreName);
  if (isPureAscii) {
    const normArea = normalizeMatchText(area);
    const hasHkContext =
      /香港|hongkong|hk|九龍|kowloon|港島|新界|causewaybay|wanchai|tsimshatsui|mongkok|central|jordan|shatin/.test(hay) ||
      (normArea.length >= 2 && hay.includes(normArea));
    if (!hasHkContext) return false;
  }

  const normCore = normalizeMatchText(coreName);
  const normFull = normalizeMatchText(fullName);
  if (normCore.length >= 2 && !HK_PLACE_WORDS.has(coreName) && hay.includes(normCore)) return true;
  if (normFull.length >= 2 && !HK_PLACE_WORDS.has(fullName) && hay.includes(normFull)) return true;
  // Allow matching distinct CJK brand segments (>= 2 chars), strictly excluding HK district names
  const cjkParts = (coreName.match(/[\u4e00-\u9fff]{2,}/g) || []).filter(seg => !HK_PLACE_WORDS.has(seg));
  if (cjkParts.some(seg => hay.includes(normalizeMatchText(seg)))) return true;
  return false;
}

function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(s); } catch { return String(s || ""); }
}

function parsePlatformItem(rawUrl, title, snippet) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const p = u.pathname;
  let platform = "", kind = "", handle = "", dedupeId = "";

  if (host === "threads.net" || host === "threads.com") {
    const m = p.match(/^\/(@[A-Za-z0-9_.]+)\/post\/([A-Za-z0-9_-]+)/);
    if (!m) return null;
    platform = "threads";
    kind = "貼文";
    handle = m[1];
    dedupeId = `threads:${m[2]}`;
  } else if (host === "instagram.com") {
    const m = p.match(/^\/(?:([A-Za-z0-9_.]+)\/)?(p|reel)\/([A-Za-z0-9_-]+)/);
    if (!m) return null;
    platform = "instagram";
    kind = m[2] === "reel" ? "Reel" : "Post";
    if (m[1] && m[1] !== "p" && m[1] !== "reel") handle = "@" + m[1];
    dedupeId = `ig:${m[2]}:${m[3]}`;
  } else {
    return null;
  }

  const cleanTitle = String(title || "")
    .replace(/\uFFFC/g, "")
    .replace(/\s*[-–|•]\s*(?:Instagram|Threads).*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 110);
  const cleanSnippet = String(snippet || "")
    .replace(/\uFFFC/g, "")
    .replace(/\[Log In\]\([^)]*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);

  // Skip login-wall stubs with no meaningful preview content
  if ((!cleanTitle || /^instagram$/i.test(cleanTitle)) && (!cleanSnippet || cleanSnippet.length < 10)) {
    return null;
  }

  const sentiment = classifyHkSentiment(`${cleanTitle} ${cleanSnippet}`);
  return {
    dedupeId,
    platform,
    kind,
    handle,
    title: cleanTitle || (handle ? `${handle} · ${kind}` : `Instagram ${kind}`),
    snippet: cleanSnippet,
    url: u.toString(),
    sentiment
  };
}

// Primary free keyless public search index: Firecrawl Keyless /v2/search (official daily free per-IP quota)
async function searchViaFirecrawl(query, limit = 10) {
  const headers = { "Content-Type": "application/json" };
  const key = (process.env.FIRECRAWL_API_KEY || "").trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  const resp = await fetch("https://api.firecrawl.dev/v2/search", {
    method: "POST",
    headers,
    body: JSON.stringify({ query, limit, country: "HK", lang: "zh-hk" }),
    signal: AbortSignal.timeout(9000)
  });
  if (!resp.ok) {
    const err = new Error(`Firecrawl HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  const data = await resp.json();
  const web = (data && data.data && data.data.web) || [];
  return web.map(r => ({
    url: r.url || "",
    title: r.title || "",
    snippet: r.description || ""
  }));
}

// Secondary free keyless fallback: Exa Free MCP (official hosted keyless web_search_exa)
async function searchViaExaMcp(query, numResults = 8) {
  const endpoint = "https://mcp.exa.ai/mcp";
  const init = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "hohungry", version: "1.0" } }
    }),
    signal: AbortSignal.timeout(7000)
  });
  if (!init.ok) throw new Error(`Exa init HTTP ${init.status}`);
  const sid = init.headers.get("mcp-session-id");
  await init.text();
  const headers = { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" };
  if (sid) headers["mcp-session-id"] = sid;
  const call = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "web_search_exa", arguments: { query, numResults } }
    }),
    signal: AbortSignal.timeout(9000)
  });
  if (!call.ok) throw new Error(`Exa search HTTP ${call.status}`);
  const rawText = await call.text();
  // Extract text payload from SSE or JSON response
  let textBlob = "";
  for (const line of rawText.split("\n")) {
    const trimmed = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const obj = JSON.parse(trimmed);
      const parts = obj && obj.result && obj.result.content;
      if (Array.isArray(parts)) {
        textBlob += parts.map(c => c.text || "").join("\n");
      }
    } catch {}
  }
  if (!textBlob) return [];
  // Parse Exa's "Title: ...\nURL: ...\n...\nText/Highlights: ..." blocks
  const blocks = textBlob.split(/\n(?=Title:\s)/);
  const out = [];
  for (const blk of blocks) {
    const titleM = blk.match(/^Title:\s*(.+)/m);
    const urlM = blk.match(/^URL:\s*(https?:\/\/\S+)/m);
    if (!urlM) continue;
    const snipM = blk.match(/(?:Highlights|Text):\s*([\s\S]+)/);
    out.push({
      url: urlM[1].trim(),
      title: titleM ? titleM[1].trim() : "",
      snippet: snipM ? snipM[1].replace(/\s+/g, " ").trim().slice(0, 220) : ""
    });
  }
  return out;
}

// Optional keyed provider: Brave Search API (if BRAVE_SEARCH_API_KEY env var is set)
async function searchViaBrave(query) {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=10&country=HK&search_lang=zh-hant`;
  const resp = await fetch(url, {
    headers: { "Accept": "application/json", "X-Subscription-Token": process.env.BRAVE_SEARCH_API_KEY.trim() },
    signal: AbortSignal.timeout(8000)
  });
  if (!resp.ok) throw new Error(`Brave HTTP ${resp.status}`);
  const data = await resp.json();
  return ((data.web && data.web.results) || []).map(r => ({
    url: r.url || "",
    title: r.title || "",
    snippet: r.description || ""
  }));
}

function summarizeSentiment(items) {
  const rec = items.filter(i => i.sentiment && i.sentiment.tag === "recommended").length;
  const avoid = items.filter(i => i.sentiment && i.sentiment.tag === "avoid").length;
  if (avoid > 0 && avoid >= rec) return { tag: "avoid", label: "⚠️ 有伏／唔推薦提醒" };
  if (rec > 0 && avoid === 0) return { tag: "recommended", label: "👍 貼文偏推薦" };
  if (rec > 0 && avoid > 0) return { tag: "mixed", label: "⚖️ 評價好壞參半" };
  return null;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 10240) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Request body too large."), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body."), { statusCode: 400 }));
      }
    });
    req.on("error", err => reject(err));
  });
}

async function handleSocialSearch(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { error: err.message });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const area = typeof body.area === "string" ? body.area.trim().slice(0, 60) : "";
  if (!name || name.length > 120) {
    return sendJson(res, 400, { error: "缺少餐廳名稱（1–120 字）。" });
  }

  const coreName = extractCoreName(name);
  const cacheKey = `${coreName.toLowerCase()}|${area.toLowerCase()}`;
  const cached = SOCIAL_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < SOCIAL_CACHE_TTL) {
    return sendJson(res, 200, cached.payload);
  }

  const combinedQuery = `(site:threads.com OR site:threads.net OR site:instagram.com/p OR site:instagram.com/reel) "${coreName}" ${area || "香港"}`.trim();

  let rawResults = [];
  let source = "";
  const providers = [];
  if ((process.env.BRAVE_SEARCH_API_KEY || "").trim()) {
    providers.push(["brave", () => searchViaBrave(combinedQuery)]);
  }
  providers.push(["firecrawl_keyless", () => searchViaFirecrawl(combinedQuery, 10)]);
  providers.push(["exa_free_mcp", () => searchViaExaMcp(`site:threads.com OR site:instagram.com "${coreName}" ${area || "香港"}`, 8)]);

  for (const [providerName, fn] of providers) {
    try {
      rawResults = await fn();
      source = providerName;
      break;
    } catch {
      // Fall through cleanly to next legitimate public index provider (never bypassing CAPTCHAs/logins)
    }
  }

  const seen = new Set();
  const threadsItems = [];
  const igItems = [];
  for (const r of rawResults) {
    const item = parsePlatformItem(r.url, r.title, r.snippet);
    if (!item || seen.has(item.dedupeId)) continue;
    if (!matchesRestaurant(coreName, name, area, item.title, item.snippet, item.url)) continue;
    seen.add(item.dedupeId);
    const clean = {
      platform: item.platform,
      kind: item.kind,
      handle: item.handle,
      title: item.title,
      snippet: item.snippet,
      url: item.url,
      sentiment: item.sentiment
    };
    if (item.platform === "threads" && threadsItems.length < 2) threadsItems.push(clean);
    else if (item.platform === "instagram" && igItems.length < 2) igItems.push(clean);
  }

  // Up to 4 real verified items (balanced between Threads and IG Posts/Reels)
  const items = [...threadsItems, ...igItems];
  const payload = {
    query: [coreName, area].filter(Boolean).join(" "),
    source: source || "unavailable",
    found: items.length > 0,
    count: items.length,
    threadsCount: threadsItems.length,
    instagramCount: igItems.length,
    sentimentSummary: items.length > 0 ? summarizeSentiment(items) : null,
    items
  };

  // Only cache when a provider actually responded cleanly
  if (source) {
    if (SOCIAL_CACHE.size >= 400) SOCIAL_CACHE.clear();
    SOCIAL_CACHE.set(cacheKey, { at: Date.now(), payload });
  }
  return sendJson(res, 200, payload);
}

// In-memory TTL cache for direct OpenRice restaurant URL resolution (60 min TTL, max 400 entries)
const OPENRICE_CACHE = new Map();
const OPENRICE_CACHE_TTL = 60 * 60 * 1000;

function canonicalizeOpenRiceRestaurantUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || "")); } catch { return ""; }
  const host = u.hostname.toLowerCase();
  if (host !== "openrice.com" && !host.endsWith(".openrice.com")) return "";
  const m = u.pathname.match(/^\/(?:zh|en)\/hongkong\/(r-[^/?#\s]+-r\d+)(?:\/|$)/i);
  if (!m) return "";
  return `https://www.openrice.com/zh/hongkong/${m[1]}`;
}

async function handleOpenRiceResolve(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { error: err.message });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const rawArea = typeof body.area === "string" ? body.area.trim().slice(0, 60) : "";
  const area = rawArea.split(/[\/／]+/)[0].trim();
  if (!name || name.length > 120) {
    return sendJson(res, 400, { error: "缺少餐廳名稱（1–120 字）。" });
  }

  const coreName = extractCoreName(name);
  const cacheKey = `${coreName.toLowerCase()}|${area.toLowerCase()}`;
  const cached = OPENRICE_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < OPENRICE_CACHE_TTL) {
    return sendJson(res, 200, cached.payload);
  }

  const q = `site:openrice.com/zh/hongkong/r- "${coreName}" ${area || "香港"}`.trim();
  const providers = [];
  if ((process.env.BRAVE_SEARCH_API_KEY || "").trim()) {
    providers.push(["brave", () => searchViaBrave(q)]);
  }
  providers.push(["firecrawl_keyless", () => searchViaFirecrawl(q, 6)]);
  providers.push(["exa_free_mcp", () => searchViaExaMcp(q, 5)]);

  let rawResults = [];
  let source = "";
  for (const [providerName, fn] of providers) {
    try {
      rawResults = await fn();
      source = providerName;
      break;
    } catch {
      // Fall through cleanly to next legitimate public index provider
    }
  }

  let matchedUrl = "";
  const normArea = normalizeMatchText(area);
  for (const r of rawResults) {
    const canon = canonicalizeOpenRiceRestaurantUrl(r.url);
    if (!canon) continue;
    if (!matchesRestaurant(coreName, name, area, r.title, r.snippet, canon)) continue;
    // Prefer exact area match when multiple branches exist
    if (!matchedUrl) matchedUrl = canon;
    if (normArea.length >= 2 && normalizeMatchText(`${r.title} ${r.snippet} ${decodeURIComponentSafe(canon)}`).includes(normArea)) {
      matchedUrl = canon;
      break;
    }
  }

  const payload = {
    found: Boolean(matchedUrl),
    url: matchedUrl,
    source: source || "unavailable"
  };

  if (source) {
    if (OPENRICE_CACHE.size >= 400) OPENRICE_CACHE.clear();
    OPENRICE_CACHE.set(cacheKey, { at: Date.now(), payload });
  }
  return sendJson(res, 200, payload);
}

// Fresh, cache-free Places candidate pool builder using crypto-randomized multi-center Nearby + Text + Wave-2 pagination
const HK_CUISINE_SLICES = [
  "茶餐廳 冰室 茶記",
  "日本菜 拉麵 烏冬 丼飯",
  "壽司 刺身 居酒屋 日式",
  "粉麵 米線 雲吞麵 車仔麵",
  "西餐 意粉 扒房 漢堡",
  "咖啡店 Cafe 輕食 早午餐",
  "中菜 粵菜 點心 酒樓",
  "燒味 煲仔飯 兩餸飯 小菜",
  "韓國菜 韓燒 炸雞 部隊鍋",
  "泰國菜 越南菜 河粉 咖喱",
  "台灣菜 牛肉麵 滷肉飯",
  "火鍋 打邊爐 雞煲 烤魚",
  "串燒 燒肉 烤肉 小食",
  "甜品 糖水 麵包店 蛋糕"
];

const CUISINE_SUBQUERIES = {
  "茶餐廳": ["茶餐廳 冰室", "茶記 碟頭飯 常餐", "港式 燒味 奶茶 菠蘿油", "香港 餐廳 茶樓"],
  "日本菜": ["日本菜 日式餐廳", "拉麵 烏冬 沾麵 丼飯", "壽司 刺身 居酒屋", "日式 燒肉 炸豬扒 串燒"],
  "韓國菜": ["韓國菜 韓國餐廳", "韓燒 韓國烤肉 韓式炸雞", "部隊鍋 石鍋飯 韓式料理"],
  "泰國菜": ["泰國菜 泰國餐廳", "泰式 冬蔭功 船麵 咖喱", "海南雞 串燒 泰菜"],
  "西餐": ["西餐 西餐廳", "意粉 薄餅 意大利菜", "扒房 牛扒 漢堡 法國菜", "Cafe 咖啡店 西式輕食"],
  "中菜": ["中菜 粵菜 小菜", "點心 飲茶 酒樓", "川菜 上海菜 潮州菜 客家菜", "煲仔飯 燒味 順德菜"],
  "粉麵": ["粉麵 雲吞麵 牛腩麵", "米線 酸辣米線 譚仔", "車仔麵 魚蛋粉 潮州粉麵", "拉麵 越南河粉 撈麵"],
  "壽司": ["壽司 刺身", "迴轉壽司 壽司店", "日式 魚生 丼飯 居酒屋"],
  "燒肉": ["燒肉 日式燒肉", "韓燒 韓國烤肉", "串燒 炭燒 烤肉放題"],
  "火鍋": ["火鍋 打邊爐", "雞煲 烤魚 酸菜魚", "台式火鍋 壽喜燒 涮涮鍋"],
  "甜品": ["甜品 糖水 甜品店", "雪糕 刨冰 梳乎厘 班戟", "蛋糕 麵包店 烘焙 咖啡店"],
  "咖啡": ["咖啡店 Cafe", "精品咖啡 Coffee Shop", "輕食 烘焙 早午餐 甜品"]
};

const CUISINE_TO_NEARBY_TYPES = {
  "茶餐廳": ["chinese_restaurant", "cafe", "restaurant", "fast_food_restaurant"],
  "日本菜": ["japanese_restaurant", "ramen_restaurant", "sushi_restaurant"],
  "韓國菜": ["korean_restaurant", "barbecue_restaurant"],
  "泰國菜": ["thai_restaurant", "vietnamese_restaurant"],
  "西餐": ["italian_restaurant", "french_restaurant", "american_restaurant", "steak_house", "hamburger_restaurant", "pizza_restaurant", "cafe"],
  "中菜": ["chinese_restaurant", "restaurant"],
  "粉麵": ["ramen_restaurant", "chinese_restaurant", "vietnamese_restaurant", "restaurant"],
  "壽司": ["sushi_restaurant", "japanese_restaurant"],
  "燒肉": ["barbecue_restaurant", "japanese_restaurant", "korean_restaurant"],
  "火鍋": ["chinese_restaurant", "restaurant"],
  "甜品": ["dessert_shop", "bakery", "ice_cream_shop", "cafe"],
  "咖啡": ["cafe", "coffee_shop", "bakery", "dessert_shop"]
};

const NEARBY_TYPE_BUCKETS = [
  ["restaurant", "chinese_restaurant", "fast_food_restaurant"],
  ["japanese_restaurant", "ramen_restaurant", "sushi_restaurant", "korean_restaurant"],
  ["thai_restaurant", "vietnamese_restaurant", "indian_restaurant", "barbecue_restaurant"],
  ["italian_restaurant", "american_restaurant", "french_restaurant", "steak_house", "hamburger_restaurant", "pizza_restaurant"],
  ["cafe", "coffee_shop", "bakery", "dessert_shop"]
];

function cryptoShuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function distMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function offsetLatLng(lat, lng, northM, eastM) {
  const dLat = northM / 111320;
  const dLng = eastM / (111320 * Math.cos((lat * Math.PI) / 180));
  return { lat: lat + dLat, lng: lng + dLng };
}

function buildRotatedSubCenters(lat, lng, radius, count = 4) {
  const shift = Math.max(80, Math.round(radius * 0.46));
  const subRadius = Math.max(150, Math.round(radius * 0.56));
  const baseDeg = crypto.randomInt(0, 360);
  const pts = [];
  for (let i = 0; i < count; i++) {
    const rad = ((baseDeg + (360 / count) * i) * Math.PI) / 180;
    const pt = offsetLatLng(lat, lng, Math.cos(rad) * shift, Math.sin(rad) * shift);
    pts.push({ lat: pt.lat, lng: pt.lng, radius: subRadius });
  }
  return pts;
}

function placeFingerprint(p) {
  const cleanName = String(p.name || "")
    .replace(/[\(（][^)）]{1,30}[\)）]/g, "")
    .toLowerCase()
    .replace(/[\s·．・\-_'"‘’“”()（）【】\[\]!?！？.,，。:：/\\|]+/g, "")
    .replace(/(?:香港店|旗艦店|分店|香港)$/, "");
  const latBin = p.lat != null ? p.lat.toFixed(3) : "";
  const lngBin = p.lng != null ? p.lng.toFixed(3) : "";
  return `${cleanName}|${latBin},${lngBin}`;
}

function mapRawPlace(p, includePhotos) {
  return {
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
    photoName: includePhotos && p.photos && p.photos[0] && PHOTO_NAME_RE.test(p.photos[0].name || "")
      ? p.photos[0].name : ""
  };
}

async function callPlacesTextSearch(apiKey, fields, { textQuery, lat, lng, radius, openNow, priceLevels, pageSize = 20, rankPreference, pageToken }) {
  const payload = {
    textQuery,
    languageCode: "zh-HK",
    regionCode: "HK",
    pageSize,
    locationBias: {
      circle: { center: { latitude: lat, longitude: lng }, radius }
    }
  };
  if (openNow) payload.openNow = true;
  if (priceLevels && priceLevels.length) payload.priceLevels = priceLevels;
  if (rankPreference) payload.rankPreference = rankPreference;
  if (pageToken) payload.pageToken = pageToken;

  const mask = [...fields, "nextPageToken"].join(",");
  const resp = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": mask,
      "X-Goog-Maps-Solution-ID": "gmp_git_agentskills_v1"
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(9000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error((data && data.error && data.error.message) || `Places API error (${resp.status})`);
    err.status = resp.status;
    throw err;
  }
  return {
    places: data.places || [],
    nextPageToken: data.nextPageToken || "",
    meta: { textQuery, lat, lng, radius, openNow, priceLevels, pageSize, rankPreference }
  };
}

async function callPlacesNearbySearch(apiKey, fields, { lat, lng, radius, includedTypes, rankPreference = "DISTANCE" }) {
  const payload = {
    includedTypes,
    maxResultCount: 20,
    rankPreference,
    languageCode: "zh-HK",
    regionCode: "HK",
    locationRestriction: {
      circle: { center: { latitude: lat, longitude: lng }, radius }
    }
  };
  const resp = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": fields.join(","),
      "X-Goog-Maps-Solution-ID": "gmp_git_agentskills_v1"
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(9000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error((data && data.error && data.error.message) || `Places Nearby error (${resp.status})`);
    err.status = resp.status;
    throw err;
  }
  return { places: data.places || [], nextPageToken: "" };
}

// Safety-net fallback pool (ONLY used if live Google Places returns HTTP 429 quota exceeded — NEVER served on normal searches)
const FALLBACK_POOLS = new Map();
const FALLBACK_POOL_TTL = 6 * 60 * 60 * 1000;

async function handlePlacesSearch(req, res) {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || "").trim();
  if (!apiKey) {
    return sendJson(res, 503, { error: "伺服器未設定 GOOGLE_MAPS_API_KEY。" });
  }
  let body;
  try {
    body = await readJsonBody(req, 32768);
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { error: err.message });
  }

  const textQuery = typeof body.query === "string" ? body.query.trim() : "";
  if (!textQuery || textQuery.length > 200) {
    return sendJson(res, 400, { error: "缺少搜尋關鍵字（1–200 字）。" });
  }
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) {
    return sendJson(res, 400, { error: "座標格式無效。" });
  }
  const radius = Math.min(Math.max(Number(body.radiusMeters) || 1000, 100), 50000);
  const openNow = Boolean(body.openNow);
  const includePhotos = Boolean(body.includePhotos);
  const isRefetch = Boolean(body.isRefetch);
  const placeName = typeof body.placeName === "string" ? body.placeName.trim().slice(0, 60) : "";
  const cuisines = Array.isArray(body.cuisines)
    ? body.cuisines.filter(c => typeof c === "string" && c.trim() && c.trim() !== "乜都得").map(c => c.trim()).slice(0, 6)
    : [];
  const priceLevels = Array.isArray(body.priceLevels)
    ? body.priceLevels.filter(p => VALID_PRICE_LEVELS.has(p)) : [];
  const excludeSet = new Set(
    Array.isArray(body.excludeIds)
      ? body.excludeIds.filter(x => typeof x === "string" && x.trim()).slice(0, 300)
      : []
  );
  const usedSliceSet = new Set(
    Array.isArray(body.usedSlices)
      ? body.usedSlices.filter(x => typeof x === "string" && x.trim()).slice(0, 40)
      : []
  );

  const fields = [
    "places.id",
    "places.displayName",
    "places.primaryTypeDisplayName",
    "places.formattedAddress",
    "places.nationalPhoneNumber",
    "places.rating",
    "places.userRatingCount",
    "places.priceLevel",
    "places.currentOpeningHours.openNow",
    "places.currentOpeningHours.weekdayDescriptions",
    "places.location",
    "places.googleMapsUri"
  ];
  if (includePhotos) fields.push("places.photos");

  const searchSeed = crypto.randomBytes(6).toString("hex");
  const wave1Tasks = [];
  const newlyUsedSlices = [];
  const remainingSlices = [];

  if (cuisines.length === 0) {
    // "乜都得": initial search = 1 Nearby + 2 fresh random slices (3 calls); re-search = 2 fresh unused slices (2 calls!)
    const allSlices = cryptoShuffle(HK_CUISINE_SLICES);
    const freshSlices = allSlices.filter(s => !usedSliceSet.has(s));
    const slicePool = freshSlices.length >= 2 ? freshSlices : allSlices;
    const picked = slicePool.slice(0, 2);
    remainingSlices.push(...slicePool.slice(2));
    picked.forEach((slice, idx) => {
      newlyUsedSlices.push(slice);
      wave1Tasks.push(() => callPlacesTextSearch(apiKey, fields, {
        textQuery: [placeName, slice].filter(Boolean).join(" "),
        lat, lng, radius, openNow, priceLevels, pageSize: 20,
        rankPreference: idx % 2 === 0 ? "DISTANCE" : "RELEVANCE"
      }));
    });
    if (!isRefetch || freshSlices.length < 2) {
      const bucket = NEARBY_TYPE_BUCKETS[crypto.randomInt(NEARBY_TYPE_BUCKETS.length)];
      const pt = isRefetch ? buildRotatedSubCenters(lat, lng, radius, 1)[0] : { lat, lng, radius };
      wave1Tasks.push(() => callPlacesNearbySearch(apiKey, fields, {
        lat: pt.lat, lng: pt.lng, radius: pt.radius,
        includedTypes: bucket,
        rankPreference: crypto.randomInt(2) === 0 ? "DISTANCE" : "POPULARITY"
      }));
    }
  } else {
    // Specific cuisine(s): initial = 1 Nearby + 2 fresh sub-queries (3 calls); re-search = 2 fresh sub-queries or 1 rotated sub-center Nearby (2 calls)
    const nearbyTypes = [...new Set(cuisines.flatMap(c => CUISINE_TO_NEARBY_TYPES[c] || ["restaurant"]))].slice(0, 10);
    const subQList = [];
    for (const c of cuisines) {
      const subs = CUISINE_SUBQUERIES[c] || [c, `${c} 餐廳`, `${c} 人氣 推薦`];
      for (const s of subs) subQList.push([placeName, s].filter(Boolean).join(" "));
    }
    const allSubQs = cryptoShuffle([...new Set(subQList)]);
    const freshSubQs = allSubQs.filter(q => !usedSliceSet.has(q));
    const subPool = freshSubQs.length ? freshSubQs : allSubQs;
    const picked = subPool.slice(0, 2);
    remainingSlices.push(...subPool.slice(2));
    picked.forEach((q, idx) => {
      newlyUsedSlices.push(q);
      wave1Tasks.push(() => callPlacesTextSearch(apiKey, fields, {
        textQuery: q, lat, lng, radius, openNow, priceLevels, pageSize: 20,
        rankPreference: idx % 2 === 0 ? "DISTANCE" : "RELEVANCE"
      }));
    });
    if (!isRefetch) {
      wave1Tasks.push(() => callPlacesNearbySearch(apiKey, fields, {
        lat, lng, radius, includedTypes: nearbyTypes, rankPreference: "DISTANCE"
      }));
    } else if (freshSubQs.length < 2) {
      const pt = buildRotatedSubCenters(lat, lng, radius, 1)[0];
      wave1Tasks.push(() => callPlacesNearbySearch(apiKey, fields, {
        lat: pt.lat, lng: pt.lng, radius: pt.radius, includedTypes: nearbyTypes, rankPreference: "POPULARITY"
      }));
    }
  }

  const mergedById = new Map();
  const mergedByFp = new Map();
  const nextPageQueue = [];
  let firstError = null;
  let sawQuotaError = false;
  let anySuccess = false;

  const absorbBatch = settled => {
    for (const r of settled) {
      if (r.status === "fulfilled") {
        anySuccess = true;
        const val = r.value;
        if (val.nextPageToken && val.meta) {
          nextPageQueue.push({ token: val.nextPageToken, meta: val.meta });
        }
        for (const raw of val.places || []) {
          const mapped = mapRawPlace(raw, includePhotos);
          if (!mapped.name) continue;
          if (openNow && mapped.openNow === false) continue;
          const uid = mapped.id || placeFingerprint(mapped);
          const fp = placeFingerprint(mapped);
          const existingKey = mergedById.has(uid) ? uid : mergedByFp.get(fp);
          if (existingKey) {
            const prev = mergedById.get(existingKey);
            if (prev && !prev.photoName && mapped.photoName) mergedById.set(existingKey, mapped);
          } else {
            mergedById.set(uid, mapped);
            mergedByFp.set(fp, uid);
          }
        }
      } else {
        if (r.reason && r.reason.status === 429) sawQuotaError = true;
        if (!firstError) firstError = r.reason;
      }
    }
  };

  absorbBatch(await Promise.allSettled(wave1Tasks.map(fn => fn())));

  const fbKey = `${lat.toFixed(2)}|${lng.toFixed(2)}|${Math.round(radius / 250) * 250}|${cuisines.slice().sort().join(",") || "ALL"}|${openNow ? "1" : "0"}`;
  const now = Date.now();

  if (!anySuccess && firstError) {
    // Graceful safety net ONLY when HTTP 429 quota hits and we already have fresh places from earlier today
    const fb = FALLBACK_POOLS.get(fbKey);
    if (sawQuotaError && fb && (now - fb.at < FALLBACK_POOL_TTL) && fb.places.length) {
      return sendJson(res, 200, {
        places: cryptoShuffle(fb.places),
        poolSize: fb.places.length,
        strictCount: fb.places.length,
        strictUnseen: fb.places.length,
        wave2Used: false,
        usedSlices: newlyUsedSlices,
        searchSeed,
        fromCache: false,
        quotaFallback: true
      });
    }
    const status = firstError.status || 502;
    return sendJson(res, status, { error: firstError.message || "Google Places API 暫時無法連線。", code: status });
  }

  const countStrictUnseen = () => {
    let strictTotal = 0;
    let strictUnseen = 0;
    for (const p of mergedById.values()) {
      const d = (p.lat != null && p.lng != null) ? distMeters(lat, lng, p.lat, p.lng) : null;
      if (d == null || d <= radius) {
        strictTotal++;
        const uid = p.id || placeFingerprint(p);
        if (!excludeSet.has(uid) && !excludeSet.has(placeFingerprint(p))) strictUnseen++;
      }
    }
    return { strictTotal, strictUnseen };
  };

  // Wave 2 (quota-conscious: max 1 extra call ONLY when unseen strict pool is genuinely tiny < 14 and no 429 occurred)
  let wave2Used = false;
  const w1Counts = countStrictUnseen();
  if (!sawQuotaError && w1Counts.strictUnseen < 14) {
    let wave2Fn = null;
    if (nextPageQueue.length) {
      const pg = nextPageQueue[0];
      wave2Fn = () => callPlacesTextSearch(apiKey, fields, { ...pg.meta, pageToken: pg.token });
    } else if (remainingSlices.length) {
      const extra = remainingSlices[0];
      newlyUsedSlices.push(extra);
      const q = cuisines.length === 0 ? [placeName, extra].filter(Boolean).join(" ") : extra;
      wave2Fn = () => callPlacesTextSearch(apiKey, fields, {
        textQuery: q, lat, lng, radius, openNow, priceLevels, pageSize: 20, rankPreference: "DISTANCE"
      });
    }
    if (wave2Fn) {
      wave2Used = true;
      absorbBatch(await Promise.allSettled([wave2Fn()]));
    }
  }

  const finalCounts = countStrictUnseen();
  const places = cryptoShuffle([...mergedById.values()]);

  // Update 429 safety-net pool (merges newly discovered places; never served while live quota is available)
  if (places.length) {
    const prevFb = FALLBACK_POOLS.get(fbKey);
    const fbMap = new Map();
    if (prevFb && now - prevFb.at < FALLBACK_POOL_TTL) {
      for (const p of prevFb.places) fbMap.set(p.id || placeFingerprint(p), p);
    }
    for (const p of places) fbMap.set(p.id || placeFingerprint(p), p);
    if (FALLBACK_POOLS.size >= 60) FALLBACK_POOLS.clear();
    FALLBACK_POOLS.set(fbKey, { at: now, places: [...fbMap.values()].slice(0, 220) });
  }

  return sendJson(res, 200, {
    places,
    poolSize: places.length,
    strictCount: finalCounts.strictTotal,
    strictUnseen: finalCounts.strictUnseen,
    wave2Used,
    usedSlices: newlyUsedSlices,
    searchSeed,
    fromCache: false
  });
}

async function handlePlacePhoto(req, res, searchParams) {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || "").trim();
  if (!apiKey) {
    res.writeHead(503);
    return res.end("Places API unavailable");
  }
  const photoName = (searchParams.get("name") || "").trim();
  if (!PHOTO_NAME_RE.test(photoName)) {
    res.writeHead(400);
    return res.end("Invalid photo name");
  }
  try {
    const resp = await fetch(`https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=800`, {
      headers: {
        "X-Goog-Api-Key": apiKey,
        "X-Goog-Maps-Solution-ID": "gmp_git_agentskills_v1"
      },
      redirect: "follow"
    });
    if (!resp.ok) {
      res.writeHead(resp.status);
      return res.end("Photo unavailable");
    }
    const contentType = resp.headers.get("content-type") || "image/jpeg";
    const buf = Buffer.from(await resp.arrayBuffer());
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(buf);
  } catch {
    res.writeHead(502);
    res.end("Photo fetch failed");
  }
}

const server = http.createServer((req, res) => {
  let parsed;
  try {
    parsed = new URL(req.url, "http://localhost");
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Bad Request");
  }
  const { pathname, searchParams } = parsed;

  if (pathname === "/api/status" && req.method === "GET") {
    return sendJson(res, 200, {
      placesEnabled: Boolean((process.env.GOOGLE_MAPS_API_KEY || "").trim()),
      socialIndexEnabled: true,
      openRiceResolveEnabled: true,
      version: "20261224d"
    });
  }
  if (pathname === "/api/places/search" && req.method === "POST") {
    return handlePlacesSearch(req, res);
  }
  if (pathname === "/api/places/photo" && req.method === "GET") {
    return handlePlacePhoto(req, res, searchParams);
  }
  if (pathname === "/api/social/search" && req.method === "POST") {
    return handleSocialSearch(req, res);
  }
  if (pathname === "/api/openrice/resolve" && req.method === "POST") {
    return handleOpenRiceResolve(req, res);
  }
  if (pathname === "/favicon.ico" && (req.method === "GET" || req.method === "HEAD")) {
    res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" });
    return req.method === "HEAD" ? res.end() : res.end(FAVICON_SVG);
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Method Not Allowed");
  }
  const entry = PUBLIC_FILES.get(pathname);
  if (!entry) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not Found");
  }
  const filePath = path.join(ROOT, entry.file);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Internal Server Error");
    }
    res.writeHead(200, {
      "Content-Type": entry.type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      "Pragma": "no-cache",
      "Expires": "0"
    });
    if (req.method === "HEAD") return res.end();
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`yi-zhen-shi-mie-hao listening on http://${HOST}:${PORT}`);
});
