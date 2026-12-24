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
    return sendJson(res, 200, { placesEnabled: Boolean((process.env.GOOGLE_MAPS_API_KEY || "").trim()) });
  }
  if (pathname === "/api/places/search" && req.method === "POST") {
    return handlePlacesSearch(req, res);
  }
  if (pathname === "/api/places/photo" && req.method === "GET") {
    return handlePlacePhoto(req, res, searchParams);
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
