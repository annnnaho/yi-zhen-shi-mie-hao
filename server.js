"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");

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

// Short-lived in-memory cache for social search responses (10 min TTL, max 200 entries)
const SOCIAL_CACHE = new Map();
const SOCIAL_CACHE_TTL = 10 * 60 * 1000;

const POSITIVE_CUES = [
  "好食", "超好食", "好好食", "必試", "必食", "推薦", "推介", "大推",
  "高質", "抵食", "回頭", "再訪", "好味", "超正", "好正", "冇伏", "值得"
];
const NEGATIVE_CUES = [
  "中伏", "好伏", "伏爆", "大伏", "伏店", "唔推薦", "不推薦", "難食",
  "唔好食", "踩雷", "避雷", "雷店", "黑店", "唔值", "好失望", "永不錄用"
];

function classifyHkSentiment(text) {
  const s = String(text || "");
  if (!s.trim()) return { tag: "neutral", label: "💬 食評討論" };
  let pos = 0, neg = 0;
  for (const w of POSITIVE_CUES) if (s.includes(w)) pos++;
  for (const w of NEGATIVE_CUES) if (s.includes(w)) neg++;
  // Guard against "冇伏" counting as negative
  if (s.includes("冇伏") && neg > 0 && !s.includes("中伏")) neg = Math.max(0, neg - 1);
  if (neg > 0 && neg >= pos) return { tag: "avoid", label: "⚠️ 伏（唔推薦）" };
  if (pos > 0 && neg === 0) return { tag: "recommended", label: "👍 推薦" };
  return { tag: "neutral", label: "💬 食評討論" };
}

function cleanRestaurantName(name) {
  return String(name || "")
    .replace(/\s*[\(（][^)）]{1,24}[\)）]\s*$/g, "")
    .trim() || String(name || "").trim();
}

function buildSocialLinks(name, area) {
  const cleanName = cleanRestaurantName(name);
  const fullQuery = [cleanName, area].filter(Boolean).join(" ").trim();
  const enc = encodeURIComponent;
  return {
    cleanName,
    query: fullQuery,
    threads: {
      searchUrl: `https://www.threads.net/search?q=${enc(fullQuery + " 食評")}`,
      warnUrl: `https://www.threads.net/search?q=${enc(cleanName + " 伏")}`,
      publicIndexUrl: `https://www.google.com/search?q=${enc(`(site:threads.net OR site:threads.com) "${cleanName}" ${area || ""}`.trim())}`
    },
    instagram: {
      searchUrl: `https://www.instagram.com/explore/search/keyword/?q=${enc(fullQuery)}`,
      postsReelsIndexUrl: `https://www.google.com/search?q=${enc(`(site:instagram.com/p OR site:instagram.com/reel) "${cleanName}" ${area || ""}`.trim())}`
    }
  };
}

function parsePlatformItem(rawUrl, title, snippet) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const p = u.pathname;
  let platform = "", kind = "", handle = "";
  if (host === "threads.net" || host === "threads.com") {
    const m = p.match(/^\/(@[A-Za-z0-9_.]+)\/post\/([A-Za-z0-9_-]+)/);
    if (!m) return null;
    platform = "threads";
    kind = "貼文";
    handle = m[1];
  } else if (host === "instagram.com") {
    const m = p.match(/^\/(p|reel)\/([A-Za-z0-9_-]+)/);
    if (!m) return null;
    platform = "instagram";
    kind = m[1] === "reel" ? "Reel" : "Post";
  } else {
    return null;
  }
  const cleanTitle = String(title || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const cleanSnippet = String(snippet || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const sentiment = classifyHkSentiment(cleanTitle + " " + cleanSnippet);
  return {
    platform,
    kind,
    handle,
    title: cleanTitle || (handle ? `${handle} · ${kind}` : `Instagram ${kind}`),
    snippet: cleanSnippet,
    url: u.toString(),
    sentiment
  };
}

function getSocialIndexProvider() {
  if ((process.env.BRAVE_SEARCH_API_KEY || "").trim()) return "brave";
  if ((process.env.GOOGLE_CSE_API_KEY || "").trim() && (process.env.GOOGLE_CSE_CX || "").trim()) return "google_cse";
  return "";
}

async function queryOfficialSearchIndex(provider, query) {
  if (provider === "brave") {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8&country=HK&search_lang=zh-hant`;
    const resp = await fetch(url, {
      headers: {
        "Accept": "application/json",
        "X-Subscription-Token": process.env.BRAVE_SEARCH_API_KEY.trim()
      },
      signal: AbortSignal.timeout(7000)
    });
    if (!resp.ok) throw new Error(`Search index HTTP ${resp.status}`);
    const data = await resp.json();
    return ((data.web && data.web.results) || []).map(r => ({
      url: r.url || "",
      title: r.title || "",
      snippet: r.description || ""
    }));
  }
  if (provider === "google_cse") {
    const url = new URL("https://www.googleapis.com/customsearch/v1");
    url.searchParams.set("key", process.env.GOOGLE_CSE_API_KEY.trim());
    url.searchParams.set("cx", process.env.GOOGLE_CSE_CX.trim());
    url.searchParams.set("q", query);
    url.searchParams.set("num", "8");
    url.searchParams.set("gl", "hk");
    const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(7000) });
    if (!resp.ok) throw new Error(`Search index HTTP ${resp.status}`);
    const data = await resp.json();
    return (data.items || []).map(r => ({
      url: r.link || "",
      title: r.title || "",
      snippet: r.snippet || ""
    }));
  }
  return [];
}

function summarizeSentiment(items) {
  const rec = items.filter(i => i.sentiment.tag === "recommended").length;
  const avoid = items.filter(i => i.sentiment.tag === "avoid").length;
  if (avoid > 0 && avoid >= rec) return { tag: "avoid", label: "⚠️ 有中伏／唔推薦提醒" };
  if (rec > 0 && avoid === 0) return { tag: "recommended", label: "👍 公開食評偏推薦" };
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

  const cacheKey = `${name.toLowerCase()}|${area.toLowerCase()}`;
  const cached = SOCIAL_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < SOCIAL_CACHE_TTL) {
    return sendJson(res, 200, cached.payload);
  }

  const built = buildSocialLinks(name, area);
  const provider = getSocialIndexProvider();

  let payload;
  if (!provider) {
    // Honest platform-restriction state: Threads & IG do not provide unauthenticated public search APIs
    payload = {
      query: built.query,
      mode: "platform_restricted",
      statusLabel: "需登入／平台未開公開搜尋 API",
      summary: "Threads 同 Instagram 限制未登入自動抓取 Posts／Reels，為免假造貼文或「推薦／伏」標籤，未有顯示模擬結果；可直接撳下面按鈕睇真實貼文或透過公開索引搜尋。",
      sentimentSummary: null,
      threads: {
        status: "login_required",
        statusLabel: "Threads 需登入／未開公開搜尋",
        items: [],
        links: built.threads
      },
      instagram: {
        status: "login_required",
        statusLabel: "IG 需登入／未開公開搜尋",
        items: [],
        links: built.instagram
      }
    };
  } else {
    try {
      const thQuery = `(site:threads.net OR site:threads.com) "${built.cleanName}" ${area}`.trim();
      const igQuery = `(site:instagram.com/p OR site:instagram.com/reel) "${built.cleanName}" ${area}`.trim();
      const [rawTh, rawIg] = await Promise.all([
        queryOfficialSearchIndex(provider, thQuery),
        queryOfficialSearchIndex(provider, igQuery)
      ]);
      const nameToken = built.cleanName.toLowerCase();
      const matchName = item => {
        const hay = (item.title + " " + item.snippet).toLowerCase();
        return hay.includes(nameToken) || nameToken.length <= 2;
      };
      const threadsItems = rawTh
        .map(r => parsePlatformItem(r.url, r.title, r.snippet))
        .filter(it => it && it.platform === "threads" && matchName(it))
        .slice(0, 3);
      const igItems = rawIg
        .map(r => parsePlatformItem(r.url, r.title, r.snippet))
        .filter(it => it && it.platform === "instagram" && matchName(it))
        .slice(0, 3);
      const allItems = [...threadsItems, ...igItems];
      const total = allItems.length;
      payload = {
        query: built.query,
        mode: total > 0 ? "found" : "not_found",
        statusLabel: total > 0 ? `搵到 ${total} 篇公開貼文／Reels` : "暫時未搵到公開貼文／Reels",
        summary: total > 0
          ? `由公開搜尋索引搵到 ${threadsItems.length} 篇 Threads 貼文、${igItems.length} 篇 IG Posts／Reels（標籤僅按真實摘要關鍵字判讀，非主觀評分）。`
          : `喺公開索引暫時搵唔到「${built.query}」嘅 Threads 貼文或 IG Posts／Reels，可以直接撳下面連結入平台搵最新食評。`,
        sentimentSummary: summarizeSentiment(allItems),
        threads: {
          status: threadsItems.length ? "found" : "not_found",
          statusLabel: threadsItems.length ? `搵到 ${threadsItems.length} 篇` : "暫未搵到公開貼文",
          items: threadsItems,
          links: built.threads
        },
        instagram: {
          status: igItems.length ? "found" : "not_found",
          statusLabel: igItems.length ? `搵到 ${igItems.length} 篇` : "暫未搵到公開 Posts／Reels",
          items: igItems,
          links: built.instagram
        }
      };
    } catch {
      payload = {
        query: built.query,
        mode: "unavailable",
        statusLabel: "公開搜尋暫時繁忙",
        summary: "公開貼文搜尋暫時無法連線，已為你準備好 Threads／IG 直接搜尋連結。",
        sentimentSummary: null,
        threads: { status: "unavailable", statusLabel: "暫未能查詢", items: [], links: built.threads },
        instagram: { status: "unavailable", statusLabel: "暫未能查詢", items: [], links: built.instagram }
      };
    }
  }

  if (SOCIAL_CACHE.size >= 200) SOCIAL_CACHE.clear();
  SOCIAL_CACHE.set(cacheKey, { at: Date.now(), payload });
  return sendJson(res, 200, payload);
}

async function handlePlacesSearch(req, res) {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || "").trim();
  if (!apiKey) {
    return sendJson(res, 503, { error: "伺服器未設定 GOOGLE_MAPS_API_KEY。" });
  }
  let body;
  try {
    body = await readJsonBody(req);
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
  const pageSize = Math.min(Math.max(parseInt(body.maxResultCount, 10) || 15, 1), 20);
  const openNow = Boolean(body.openNow);
  const includePhotos = Boolean(body.includePhotos);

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

  const payload = {
    textQuery,
    languageCode: "zh-HK",
    regionCode: "HK",
    pageSize,
    locationBias: {
      circle: {
        center: { latitude: lat, longitude: lng },
        radius
      }
    }
  };
  if (openNow) payload.openNow = true;
  if (Array.isArray(body.priceLevels)) {
    const valid = body.priceLevels.filter(p => VALID_PRICE_LEVELS.has(p));
    if (valid.length) payload.priceLevels = valid;
  }

  try {
    const resp = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": fields.join(","),
        "X-Goog-Maps-Solution-ID": "gmp_git_agentskills_v1"
      },
      body: JSON.stringify(payload)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = (data && data.error && data.error.message) || `Places API error (${resp.status})`;
      return sendJson(res, resp.status, { error: msg, code: resp.status });
    }
    const places = (data.places || []).map(p => ({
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
    })).filter(p => p.name);
    return sendJson(res, 200, { places });
  } catch {
    return sendJson(res, 502, { error: "暫時未能連線至 Google Places API，請稍後再試。" });
  }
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
      socialIndexEnabled: Boolean(getSocialIndexProvider())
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
      "Cache-Control": "no-cache"
    });
    if (req.method === "HEAD") return res.end();
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`yi-zhen-shi-mie-hao listening on http://${HOST}:${PORT}`);
});
