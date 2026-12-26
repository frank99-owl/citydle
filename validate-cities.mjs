// validate-cities.mjs — Citydle 城市库机器校验。每次重跑 fetch-cities.mjs 后必须跑一遍。
// 守住数据底线:画面上每一根线都是真实连续的路,几何有界,索引完整。
// 用法: node validate-cities.mjs        # 校验全部,exit 1 = 有错误
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, "public", "cities");

// 单段内相邻两点间距阈值(km)。OSM 一条 way 内的节点很密,
// 超过 WARN 多半是稀疏直路/桥,超过 FAIL 基本可断定是拼接出来的假连线。
// 水系/海岸线单独放宽:大型水体多边形的长直边是真实几何(如底特律河岸 2.3km)。
const GAP_WARN_KM = 0.8;
const GAP_FAIL_KM = 2.0;
const WATER_GAP_WARN_KM = 1.5;
const WATER_GAP_FAIL_KM = 5.0;
// 几何裁切边界 = bbox 外扩 10%(与 fetch-cities.mjs 的 CLIP_MARGIN 一致),校验再放宽到 12% 容差
const BOUND_MARGIN = 0.12;
const MIN_STREETS_WARN = 50;

const errors = [], warnings = [];
const err = (city, msg) => errors.push(city + ": " + msg);
const warn = (city, msg) => warnings.push(city + ": " + msg);
const hasName = (value) => typeof value === "string" && value.trim().length > 0;

function checkSegments(city, label, segments, bound, cosLat, gaps) {
  for (const seg of segments) {
    if (!Array.isArray(seg) || seg.length < 2) {
      err(city, label + " 存在少于 2 个点的段");
      continue;
    }
    for (let i = 0; i < seg.length; i++) {
      if (!Array.isArray(seg[i]) || seg[i].length !== 2 || !seg[i].every(Number.isFinite)) {
        err(city, label + " 存在无效坐标");
        return;
      }
      const [lat, lng] = seg[i];
      if (lat < bound.south || lat > bound.north || lng < bound.west || lng > bound.east) {
        err(city, label + " 越界点 [" + lat + "," + lng + "](裁切失效)");
        return; // 一个就够定位问题,不刷屏
      }
      if (i > 0) {
        const dLat = (lat - seg[i - 1][0]) * 111;
        const dLng = (lng - seg[i - 1][1]) * 111 * cosLat;
        const km = Math.sqrt(dLat * dLat + dLng * dLng);
        if (km > gaps.max) { gaps.max = km; gaps.where = label; }
      }
    }
  }
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "index.json" && f !== "morphology.json");
if (!files.length) {
  console.error("public/cities/ 为空,先跑 node fetch-cities.mjs");
  process.exit(1);
}

const cities = new Map();
for (const f of files.sort()) {
  const d = JSON.parse(fs.readFileSync(path.join(DIR, f)));
  const city = d.id || f;
  cities.set(d.id, { cn: d.cn, en: d.en, country: d.country });

  for (const k of ["id", "cn", "en", "country", "bbox", "source", "license", "fetchedAt", "counts", "streets", "water", "coastline"]) {
    if (d[k] === undefined) err(city, "缺少字段 " + k);
  }
  if (d.id !== f.replace(".json", "")) err(city, "id 与文件名不一致: " + f);
  if (!hasName(d.cn) || !hasName(d.en)) err(city, "无效城市名称");
  if (!hasName(d.country?.cn) || !hasName(d.country?.en)) err(city, "无效国家名称");
  if (!d.counts || !Array.isArray(d.streets) || !Array.isArray(d.water) || !Array.isArray(d.coastline)) {
    err(city, "城市统计或几何数据格式错误");
    continue;
  }
  if (!d.streets.length) err(city, "没有可用街道");
  const { north, south, east, west } = d.bbox || {};
  if (![north, south, east, west].every(Number.isFinite) || north <= south || east <= west) {
    err(city, "无效取景范围");
    continue;
  }

  const mLat = (d.bbox.north - d.bbox.south) * BOUND_MARGIN;
  const mLng = (d.bbox.east - d.bbox.west) * BOUND_MARGIN;
  const bound = { south: d.bbox.south - mLat, north: d.bbox.north + mLat, west: d.bbox.west - mLng, east: d.bbox.east + mLng };
  const cosLat = Math.cos(((d.bbox.south + d.bbox.north) / 2 / 180) * Math.PI);
  const gaps = { max: 0, where: "" };
  const waterGaps = { max: 0, where: "" };

  if (d.counts.streets !== d.streets.length) err(city, "counts.streets=" + d.counts.streets + " ≠ 实际 " + d.streets.length);
  if (d.counts.water !== d.water.length) err(city, "counts.water=" + d.counts.water + " ≠ 实际 " + d.water.length);
  if (d.counts.coastline !== d.coastline.length) err(city, "counts.coastline=" + d.counts.coastline + " ≠ 实际 " + d.coastline.length);

  let t1 = 0;
  for (const s of d.streets) {
    if (!hasName(s?.name)) {
      err(city, "无效街道名称");
      continue;
    }
    if (!Number.isFinite(s.km) || s.km < 0) err(city, "街道 " + s.name + " 长度无效");
    if (![1, 2, 3].includes(s.tier)) err(city, "街道 " + s.name + " tier 非法: " + s.tier);
    if (s.tier === 1) t1++;
    if (!Array.isArray(s.segments) || !s.segments.length) err(city, "街道 " + s.name + " 没有有效路段");
    else checkSegments(city, "街道[" + s.name + "]", s.segments, bound, cosLat, gaps);
  }
  checkSegments(city, "水系", d.water, bound, cosLat, waterGaps);
  checkSegments(city, "海岸线", d.coastline, bound, cosLat, waterGaps);

  if (gaps.max > GAP_FAIL_KM) err(city, "段内相邻点间距 " + gaps.max.toFixed(2) + "km @ " + gaps.where + "(疑似拼接假连线)");
  else if (gaps.max > GAP_WARN_KM) warn(city, "段内最大间距 " + gaps.max.toFixed(2) + "km @ " + gaps.where + "(检查是否稀疏桥段)");
  if (waterGaps.max > WATER_GAP_FAIL_KM) err(city, "水体段内间距 " + waterGaps.max.toFixed(2) + "km @ " + waterGaps.where + "(疑似拼接假连线)");
  else if (waterGaps.max > WATER_GAP_WARN_KM) warn(city, "水体段内最大间距 " + waterGaps.max.toFixed(2) + "km @ " + waterGaps.where);
  if (d.streets.length < MIN_STREETS_WARN) warn(city, "街道仅 " + d.streets.length + " 条,辨识度可能不足");
  if (t1 === 0) warn(city, "没有 tier 1 干道,线索 1 使用低等级道路补足骨架");
}

// index.json 完整性:必须与磁盘文件一一对应
const idxPath = path.join(DIR, "index.json");
if (!fs.existsSync(idxPath)) err("index", "index.json 不存在");
else {
  const idx = JSON.parse(fs.readFileSync(idxPath));
  const idxIds = new Set(idx.map((c) => c.id));
  if (idxIds.size !== idx.length) err("index", "城市 id 重复");
  for (const id of cities.keys()) if (!idxIds.has(id)) err("index", "缺少城市 " + id);
  for (const entry of idx) {
    const city = cities.get(entry.id);
    if (!city) err("index", "幽灵条目 " + entry.id + "(无对应文件)");
    else if (entry.cn !== city.cn || entry.en !== city.en ||
      entry.country?.cn !== city.country?.cn || entry.country?.en !== city.country?.en) {
      err("index", entry.id + " 城市名或国家与数据文件不一致");
    }
  }
}

console.log("校验 " + files.length + " 城:" + errors.length + " 错误 / " + warnings.length + " 警告\n");
for (const e of errors) console.log("  ✗ " + e);
for (const w of warnings) console.log("  ⚠ " + w);
if (!errors.length && !warnings.length) console.log("  全部通过 ✓");
process.exit(errors.length ? 1 : 0);
