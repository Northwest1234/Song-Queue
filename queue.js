const { timingSafeEqual, createHash, randomUUID } = require('node:crypto');

const KEY = 'songqueue';
const MAX = 100;

// เพิ่มเพลงแบบ atomic: กันเพลงซ้ำและคิวเต็ม
const ADD = `
local items = redis.call('LRANGE', KEYS[1], 0, -1)
if #items >= tonumber(ARGV[3]) then return 'full' end
for _, v in ipairs(items) do
  if cjson.decode(v).videoId == ARGV[2] then return 'dup' end
end
redis.call('RPUSH', KEYS[1], ARGV[1])
return 'ok'`;

// ลบตาม id (เรียกซ้ำได้ ไม่ลบเพลงอื่นผิด)
const REMOVE = `
for _, v in ipairs(redis.call('LRANGE', KEYS[1], 0, -1)) do
  if cjson.decode(v).id == ARGV[1] then
    redis.call('LREM', KEYS[1], 1, v)
    return 'ok'
  end
end
return 'none'`;

async function redis(...cmd) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('ยังไม่ได้เชื่อมฐานข้อมูล Redis');
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(cmd),
  });
  const data = await r.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

function videoIdFrom(text) {
  const m = String(text || '').match(/https?:\/\/[^\s]+/);
  if (!m) return null;
  let u;
  try { u = new URL(m[0]); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else id = (u.pathname.match(/^\/(shorts|live|embed)\/([^/]+)/) || [])[2];
  }
  return /^[\w-]{11}$/.test(id || '') ? id : null;
}

function isOwner(password) {
  const real = process.env.OWNER_PASSWORD;
  if (!real || typeof password !== 'string') return false;
  const hash = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(password), hash(real));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const send = (code, body) => res.status(code).json(body);
  try {
    if (req.method === 'GET') {
      const items = await redis('LRANGE', KEY, 0, -1);
      return send(200, { queue: items.map((v) => JSON.parse(v)) });
    }
    if (req.method !== 'POST') return send(405, { error: 'ไม่รองรับ' });

    const body = req.body || {};
    const ip = String(req.headers['x-forwarded-for'] || 'local').split(',')[0];

    if (body.action === 'add') {
      const videoId = videoIdFrom(body.url);
      if (!videoId) return send(400, { error: 'ลิงก์ YouTube ไม่ถูกต้อง' });

      const rate = `${KEY}:rate:${ip}`;
      const n = await redis('INCR', rate);
      if (n === 1) await redis('EXPIRE', rate, 60);
      if (n > 15) return send(429, { error: 'ส่งถี่เกินไป รอสักครู่' });

      const info = await fetch(
        'https://www.youtube.com/oembed?format=json&url=' +
          encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)
      );
      if (!info.ok) return send(400, { error: 'เพลงนี้เปิดไม่ได้ (เป็นส่วนตัว ถูกลบ หรือห้ามฝัง)' });
      const { title } = await info.json();

      const name = String(body.name || '').trim().slice(0, 30) || 'ไม่ระบุชื่อ';
      const item = JSON.stringify({ id: randomUUID(), videoId, title, name });
      const result = await redis('EVAL', ADD, 1, KEY, item, videoId, MAX);
      if (result === 'dup') return send(409, { error: 'เพลงนี้อยู่ในคิวแล้ว' });
      if (result === 'full') return send(409, { error: 'คิวเต็มแล้ว' });
      return send(200, { ok: true, title });
    }

    if (body.action === 'login' || body.action === 'remove') {
      const fails = `${KEY}:fail:${ip}`;
      if (Number(await redis('GET', fails)) >= 10) return send(429, { error: 'ลองผิดหลายครั้ง รอ 10 นาที' });
      if (!isOwner(body.password)) {
        await redis('INCR', fails);
        await redis('EXPIRE', fails, 600);
        return send(401, { error: 'รหัสผ่านไม่ถูกต้อง' });
      }
      if (body.action === 'remove') await redis('EVAL', REMOVE, 1, KEY, String(body.id || ''));
      return send(200, { ok: true });
    }
    return send(400, { error: 'คำสั่งไม่ถูกต้อง' });
  } catch (e) {
    console.error(e);
    return send(500, { error: 'ระบบขัดข้อง ตรวจการตั้งค่าฐานข้อมูล' });
  }
};
