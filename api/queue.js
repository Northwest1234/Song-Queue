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

function decodeHtml(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseLink(text) {
  const m = String(text || '').match(/https?:\/\/[^\s]+/);
  if (!m) return null;
  let u;
  try { u = new URL(m[0]); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');

  // ตรวจสอบลิงก์ YouTube
  if (host === 'youtu.be' || host === 'youtube.com') {
    let id = null;
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (u.pathname === '/watch') id = u.searchParams.get('v');
    else id = (u.pathname.match(/^\/(shorts|live|embed)\/([^/]+)/) || [])[2];
    if (/^[\w-]{11}$/.test(id || '')) return { type: 'youtube', videoId: id };
  }

  // ตรวจสอบลิงก์ Spotify
  if (host === 'open.spotify.com' || host === 'spotify.link' || host === 'spoti.fi') {
    return { type: 'spotify', url: u.toString() };
  }

  return null;
}

async function resolveSpotifyToYouTube(spotifyUrl) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  // ดึงหน้า Spotify (รองรับลิงก์ย่อ spotify.link ด้วย)
  const pageRes = await fetch(spotifyUrl, { headers, redirect: 'follow' });
  const finalUrl = pageRes.url || spotifyUrl;
  const parsedFinal = new URL(finalUrl);

  if (!/\/track\/[\w]+/.test(parsedFinal.pathname)) {
    throw new Error('รองรับเฉพาะลิงก์เพลงเดี่ยว (Track) ของ Spotify เท่านั้น');
  }

  const html = await pageRes.text();
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1];

  let songTitle = decodeHtml(ogTitle || '');
  let artist = decodeHtml((ogDesc || '').split('·')[0] || '').trim();

  // สำรองกรณีหน้าเว็บไม่ส่ง meta tag ให้ดึงจาก oEmbed
  if (!songTitle) {
    const oembedRes = await fetch(
      'https://open.spotify.com/oembed?url=' + encodeURIComponent(parsedFinal.origin + parsedFinal.pathname)
    );
    if (oembedRes.ok) {
      const oembed = await oembedRes.json();
      songTitle = oembed.title || '';
    }
  }

  if (!songTitle) throw new Error('อ่านชื่อเพลงจากลิงก์ Spotify ไม่ได้');

  const query = artist ? `${artist} - ${songTitle}` : songTitle;
  const searchRes = await fetch(
    'https://www.youtube.com/results?search_query=' + encodeURIComponent(query + ' official audio'),
    { headers }
  );
  const searchHtml = await searchRes.text();
  const candidates = [...new Set(
    [...searchHtml.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})"/g)].map((m) => m[1])
  )].slice(0, 5);

  for (const videoId of candidates) {
    const info = await fetch(
      'https://www.youtube.com/oembed?format=json&url=' +
        encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)
    );
    if (info.ok) {
      return { videoId, title: query };
    }
  }

  throw new Error('ไม่พบเพลงนี้บน YouTube สำหรับเล่นเสียง');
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
      const parsed = parseLink(body.url);
      if (!parsed) return send(400, { error: 'ลิงก์ไม่ถูกต้อง (รองรับ YouTube และ Spotify)' });

      const rate = `${KEY}:rate:${ip}`;
      const n = await redis('INCR', rate);
      if (n === 1) await redis('EXPIRE', rate, 60);
      if (n > 15) return send(429, { error: 'ส่งถี่เกินไป รอสักครู่' });

      let videoId, title;
      if (parsed.type === 'youtube') {
        videoId = parsed.videoId;
        const info = await fetch(
          'https://www.youtube.com/oembed?format=json&url=' +
            encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)
        );
        if (!info.ok) return send(400, { error: 'เพลงนี้เปิดไม่ได้ (เป็นส่วนตัว ถูกลบ หรือห้ามฝัง)' });
        ({ title } = await info.json());
      } else {
        try {
          ({ videoId, title } = await resolveSpotifyToYouTube(parsed.url));
        } catch (err) {
          return send(400, { error: err.message });
        }
      }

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
    
