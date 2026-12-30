async () => {
  // Box (web, logged-in session of the user): every file under the root folder with its modified date.
  // Returns ids, paths, dates only — nothing secret. The root id / name come from .claude/spec-sync.json (sync.js snippet).
  const ROOT = __ROOT_ID__, ROOT_NAME = __ROOT_NAME__, out = [];
  async function walk(id, p) {
    let page = 1, total = 0, got = 0; const seen = new Set();
    do {
      const r = await fetch(`/app-api/enduserapp/folder/${id}?pageNumber=${page}&pageSize=1000`, { credentials: 'include' });
      if (!r.ok) throw new Error('Box listing failed ' + r.status + ' (not logged in to Box?)');
      const j = await r.json(); total = j.folderItemCount || 0;
      if (page === 1) out.push({ type: 'folder', id, path: p, count: total });
      const items = j.items || []; got += items.length;
      for (const it of items) {
        if (seen.has(it.typedID)) continue; seen.add(it.typedID);
        if (it.type === 'folder') await walk(it.id, p + '/' + it.name);
        else out.push({ type: 'file', id: it.id, path: p + '/' + it.name, ext: it.extension, date: it.date });
      }
      page++;
      if (!items.length || page > 50) break;
    } while (got < total);
  }
  await walk(ROOT, ROOT_NAME);
  return out;
}
