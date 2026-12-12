async function api(body) {
  const r = await fetch('/api/queue', body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'เชื่อมต่อไม่ได้');
  return data;
}

// ใช้ textContent เท่านั้น กันคนใส่โค้ดมาในชื่อ
function renderQueue(list, queue, onRemove) {
  list.replaceChildren(...queue.map((s, i) => {
    const li = document.createElement('li');
    const text = document.createElement('span');
    const who = document.createElement('small');
    text.textContent = (i === 0 ? '▶ ' : i + '. ') + s.title;
    who.textContent = 'ขอโดย ' + s.name;
    text.append(who);
    li.append(text);
    if (onRemove) {
      const b = document.createElement('button');
      b.textContent = 'ลบ';
      b.onclick = () => onRemove(s.id);
      li.append(b);
    }
    return li;
  }));
}

// อัปเดตคิวทุก 3 วินาที
function poll(onData, onError) {
  const tick = async () => {
    try { onData((await api()).queue); }
    catch (e) { onError(e); }
    setTimeout(tick, 3000);
  };
  tick();
}
