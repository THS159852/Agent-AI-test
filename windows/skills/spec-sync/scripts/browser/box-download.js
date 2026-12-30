async () => {
  // Box: downloads the changed files as base64. The tokens stay inside the browser and are never returned.
  const ids = __IDS__; const out = {};
  if (!ids.length) return out;
  const csrf = Box.config.requestToken;
  const r = await fetch('/app-api/enduserapp/elements/tokens', { method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'Request-Token': csrf, 'X-Request-Token': csrf },
    body: JSON.stringify({ fileIDs: ids.map((i) => 'file_' + i) }) });
  if (!r.ok) throw new Error('token request failed ' + r.status + ' (log in to Box again)');
  const t = await r.json();
  for (const id of ids) {
    try {
      const k = t['file_' + id]; const tok = k && (k.read || k.write || k);
      const res = await fetch(`https://api.box.com/2.0/files/${id}/content`, { headers: { Authorization: 'Bearer ' + tok } });
      if (!res.ok) { out[id] = { err: 'HTTP ' + res.status }; continue; }
      const b = new Uint8Array(await res.arrayBuffer()); let s = '';
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      out[id] = { b64: btoa(s) };
    } catch (e) { out[id] = { err: String(e) }; }
  }
  return out;
}
