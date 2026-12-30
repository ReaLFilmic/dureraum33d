// api/bcc-poster.js — Vercel Serverless Function: 현재 한국 극장 상영작(NOW SHOWING) & 개봉예정작(COMING SOON) 실시간 포스터 프록시
const CACHE_TTL_MS = 6 * 3600 * 1000;
let slotsCache = { at: 0, paths: [] };
const imgCache = new Map();

async function pullTmdbPaths(endpoint, key) {
  const isBearer = key.length > 80 || key.startsWith("eyJ");
  const url = new URL(`https://api.themoviedb.org/3/movie/${endpoint}`);
  url.searchParams.set("language", "ko-KR");
  url.searchParams.set("region", "KR");
  url.searchParams.set("page", "1");
  const headers = { "User-Agent": "BusanCinemaCenter3D/1.0" };
  if (isBearer) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set("api_key", key);
  const r = await fetch(url.toString(), { headers });
  if (!r.ok) return [];
  const data = await r.json();
  const out = [];
  for (const it of (data && data.results) || []) {
    const pp = String((it && it.poster_path) || "").trim();
    if (pp.startsWith("/")) out.push([Number(it.id || 0), pp]);
  }
  return out;
}

async function getKrPosterPaths(key) {
  const now = Date.now();
  if (slotsCache.paths.length && now - slotsCache.at < CACHE_TTL_MS) {
    return slotsCache.paths;
  }
  const [nowList, soonList] = await Promise.all([
    pullTmdbPaths("now_playing", key).catch(() => []),
    pullTmdbPaths("upcoming", key).catch(() => []),
  ]);
  const used = new Set();
  const nowPick = [];
  for (const [id, pp] of nowList) {
    if (!used.has(id)) { used.add(id); nowPick.push(pp); }
    if (nowPick.length >= 7) break;
  }
  const soonPick = [];
  for (const [id, pp] of soonList) {
    if (!used.has(id)) { used.add(id); soonPick.push(pp); }
    if (soonPick.length >= 2) break;
  }
  while (soonPick.length < 2 && nowPick.length > 5 + soonPick.length) {
    soonPick.push(nowPick[5 + soonPick.length]);
  }
  // 좌→우 7슬롯: [0:NOW, 1:NOW, 2:SOON, 3:NOW, 4:SOON, 5:NOW, 6:NOW]
  const slots = [
    nowPick[0] || "",
    nowPick[1] || "",
    soonPick[0] || nowPick[2] || "",
    nowPick[2] || "",
    soonPick[1] || nowPick[4] || "",
    nowPick[3] || "",
    nowPick[4] || "",
  ];
  if (slots.some(Boolean)) slotsCache = { at: now, paths: slots };
  return slots;
}

export default async function handler(req, res) {
  const slot = parseInt(req.query && req.query.slot, 10);
  if (!Number.isInteger(slot) || slot < 0 || slot >= 7) {
    res.status(404).send("invalid slot");
    return;
  }
  const now = Date.now();
  const hit = imgCache.get(slot);
  if (hit && now - hit.at < CACHE_TTL_MS) {
    res.setHeader("Content-Type", hit.mime);
    res.setHeader("Cache-Control", "public, max-age=21600, s-maxage=21600, stale-while-revalidate=86400");
    res.status(200).send(hit.buf);
    return;
  }

  const key = String(process.env.TMDB_API_KEY || "").trim();
  let imgUrl = "";
  if (key) {
    const paths = await getKrPosterPaths(key);
    if (paths[slot] && paths[slot].startsWith("/")) {
      imgUrl = `https://image.tmdb.org/t/p/w500${paths[slot]}`;
    }
  }
  // TMDB_API_KEY 미설정 시 메인 필름아카이브 서버의 실시간 한국 상영작 포스터 엔드포인트로 자동 폴백
  if (!imgUrl) {
    imgUrl = `https://filmicarchive-server.vercel.app/api/watch/bcc-poster/${slot}`;
  }

  try {
    const r = await fetch(imgUrl, { headers: { "User-Agent": "BusanCinemaCenter3D/1.0" } });
    if (!r.ok) { res.status(502).send("upstream error"); return; }
    const buf = Buffer.from(await r.arrayBuffer());
    const mime = (r.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
    imgCache.set(slot, { at: now, buf, mime });
    res.setHeader("Content-Type", mime);
    res.setHeader("Cache-Control", "public, max-age=21600, s-maxage=21600, stale-while-revalidate=86400");
    res.status(200).send(buf);
  } catch (e) {
    res.status(502).send("fetch failed");
  }
}
