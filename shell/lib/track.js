function parseTime(value) {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value).trim();
  if (/^[+-]?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    if (n > 1e12) return n;
    return n * 1000;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function attr(attrs, name) {
  const re = new RegExp('\\b' + name + '\\s*=\\s*["\']([^"\']+)["\']', 'i');
  const m = attrs.match(re);
  return m ? m[1] : null;
}

function parseGpx(text) {
  const points = [];
  const re = /<(trkpt|rtept|wpt)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/gi;
  let m;
  while ((m = re.exec(text))) {
    const attrs = m[2] || '';
    const body = m[3] || '';
    const lat = Number(attr(attrs, 'lat'));
    const lng = Number(attr(attrs, 'lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const tm = body.match(/<time[^>]*>([^<]+)<\/time>/i);
    points.push({ lat, lng, time: tm ? parseTime(tm[1]) : null });
  }
  return points;
}

function parseText(text) {
  const points = [];
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    if (/[a-zA-Z]/.test(line) && !/^[+-]?\d/.test(line)) continue;
    const parts = line.split(/[\s,;]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const lat = Number(parts[0]);
    const lng = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    points.push({ lat, lng, time: parts.length >= 3 ? parseTime(parts[2]) : null });
  }
  return points;
}

function parseTrack(text) {
  const isGpx = /<(trkpt|rtept|wpt)\b/i.test(text);
  const points = (isGpx ? parseGpx(text) : parseText(text)).filter((p) => {
    return p.lat >= -90 && p.lat <= 90 && p.lng >= -180 && p.lng <= 180;
  });
  if (points.length < 2) throw new Error('坐标序列至少需要 2 个有效点');
  return points;
}

function haversine(a, b) {
  const R = 6371000;
  const toRad = (x) => x * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function buildSchedule(points, opts) {
  const speed = Number((opts || {}).speed) || 3.0;
  const minInterval = Number((opts || {}).minInterval) >= 0 ? Number(opts.minInterval) : 200;
  const maxInterval = Number((opts || {}).maxInterval) >= 0 ? Number(opts.maxInterval) : 60000;
  const intervals = [0];
  const speeds = [speed];
  let timeMode = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dist = haversine(a, b);
    let interval;
    let source;
    if (a.time !== null && b.time !== null && b.time > a.time) {
      interval = b.time - a.time;
      source = 'time';
      timeMode = 1;
    } else {
      interval = dist > 0 ? (dist / speed) * 1000 : minInterval;
      source = 'distance';
    }
    if (interval > maxInterval) interval = maxInterval;
    if (interval < minInterval) interval = minInterval;
    intervals.push(interval);
    speeds.push(interval > 0 ? dist / (interval / 1000) : 0);
    if (timeMode === 1 && source !== 'time') timeMode = 2;
  }
  return { intervals, speeds, mode: timeMode === 1 ? 'time' : (timeMode === 2 ? 'mixed' : 'distance') };
}

module.exports = { parseTrack, parseTime, haversine, buildSchedule };
