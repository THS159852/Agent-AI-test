'use strict';
/**
 * More testcase sources, converted to Markdown text (headings + pipe tables) or table rows, then parsed by the normal
 * testcase parser:
 *   .docx (Word)           paragraphs, headings, tables, lists
 *   .html / .htm           exported pages (Confluence, Google Docs "Web page", Backlog page saved…): tables, headings
 *   .txt                   plain text written like Markdown sections
 *   .ods (LibreOffice)     every sheet → rows
 *   Backlog Document       JSON returned by get_document (title + json (ProseMirror) / plain)
 *   Backlog Wiki           JSON returned by get_wiki (name + content in Markdown or Backlog notation)
 */
const fs = require('fs');
const zlib = require('zlib');

// ---- zip (docx / ods) ------------------------------------------------------------------------------------------
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let k = 0; k < n; k++) {
    const method = buf.readUInt16LE(p + 10); const csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28); const el = buf.readUInt16LE(p + 30); const cl = buf.readUInt16LE(p + 32); const off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
    const lnl = buf.readUInt16LE(off + 26); const lel = buf.readUInt16LE(off + 28);
    const data = buf.subarray(off + 30 + lnl + lel, off + 30 + lnl + lel + csize);
    files[name] = () => (method === 0 ? data : zlib.inflateRawSync(data));
    p += 46 + nl + el + cl;
  }
  return files;
}
const xmlText = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCharCode(d)).replace(/&amp;/g, '&');
const cellMd = (t) => String(t).trim().replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const tableMd = (rows) => {
  if (!rows.length) return '';
  const w = Math.max(...rows.map((r) => r.length));
  const line = (r) => `| ${Array.from({ length: w }, (_, i) => cellMd(r[i] || '')).join(' | ')} |`;
  return [line(rows[0]), `|${' --- |'.repeat(w)}`, ...rows.slice(1).map(line)].join('\n');
};

// ---- Word -------------------------------------------------------------------------------------------------------
function docxToMarkdown(file) {
  const z = unzip(fs.readFileSync(file));
  if (!z['word/document.xml']) throw new Error('word/document.xml not found');
  const xml = z['word/document.xml']().toString('utf8');
  const body = (xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || xml;
  const para = (p) => {
    const style = (p.match(/<w:pStyle w:val="([^"]+)"/) || [])[1] || '';
    const runs = p.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|\t|\n/g) || [];
    const text = runs.map((r) => (r === '\t' || r === '\n' ? r : xmlText(r))).join('');
    const h = /^(Heading|見出し|Titre|berschrift)\s*(\d)/i.exec(style) || /^heading(\d)$/i.exec(style);
    const level = h ? Number(h[2] || h[1]) : 0;
    const list = /<w:numPr>/.test(p);
    return level ? `${'#'.repeat(Math.min(4, level + 1))} ${text}` : list ? `- ${text}` : text;
  };
  const out = [];
  const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g; let m;
  while ((m = re.exec(body))) {
    if (m[0].startsWith('<w:tbl>')) {
      const rows = (m[0].match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []).map((tr) => (tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || [])
        .map((tc) => (tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(para).join('\n')));
      out.push('', tableMd(rows), '');
    } else out.push(para(m[0]));
  }
  return out.join('\n');
}

// ---- HTML -------------------------------------------------------------------------------------------------------
function htmlToMarkdown(html) {
  let s = String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<table[\s\S]*?<\/table>/gi, (t) => {
    const rows = (t.match(/<tr[\s\S]*?<\/tr>/gi) || []).map((tr) => (tr.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || [])
      .map((td) => xmlText(td.replace(/<br\s*\/?>|<\/p>|<\/li>|<\/div>/gi, '\n')).replace(/\n{2,}/g, '\n').trim()));
    // keep line breaks inside cells through the tag stripping below
    return `\n\n${tableMd(rows).replace(/<br>/g, '\u0001')}\n\n`;
  });
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (m, n, t) => `\n${'#'.repeat(Math.min(4, Number(n) + 1))} ${xmlText(t).trim()}\n`);
  s = s.replace(/<li[^>]*>/gi, '\n- ').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n');
  return xmlText(s).split('\n').map((l) => (l.startsWith('|') ? l : l.trim())).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\u0001/g, '<br>');
}

// ---- LibreOffice Calc --------------------------------------------------------------------------------------------
function odsSheets(file) {
  const z = unzip(fs.readFileSync(file));
  const xml = z['content.xml']().toString('utf8');
  const sheets = [];
  for (const t of xml.match(/<table:table [\s\S]*?<\/table:table>/g) || []) {
    const name = (t.match(/table:name="([^"]*)"/) || [])[1] || 'Sheet';
    const rows = []; let rowNo = 0;
    for (const tr of t.match(/<table:table-row[ >][\s\S]*?<\/table:table-row>|<table:table-row[^>]*\/>/g) || []) {
      const rep = Math.min(Number((tr.match(/table:number-rows-repeated="(\d+)"/) || [])[1] || 1), 1000);
      const cells = [];
      for (const tc of tr.match(/<table:(?:covered-)?table-cell[^>]*\/>|<table:(?:covered-)?table-cell[^>]*>[\s\S]*?<\/table:(?:covered-)?table-cell>/g) || []) {
        const n = Math.min(Number((tc.match(/table:number-columns-repeated="(\d+)"/) || [])[1] || 1), 200);
        const text = (tc.match(/<text:p[^>]*>[\s\S]*?<\/text:p>|<text:p[^>]*\/>/g) || []).map((p) => xmlText(p.replace(/<text:line-break\/>/g, '\n').replace(/<text:s(?: text:c="(\d+)")?\/>/g, (m, c) => ' '.repeat(Number(c || 1))))).join('\n');
        for (let i = 0; i < n; i++) cells.push(text);
      }
      for (let i = 0; i < rep; i++) { rowNo++; if (cells.some((c) => c.trim())) rows.push({ cells: cells.map((c) => c.trim()), row: rowNo }); }
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

// ---- Backlog --------------------------------------------------------------------------------------------------------
/** Backlog Document (get_document): ProseMirror-like JSON in `json` (string or object); `plain` as fallback. */
function backlogDocumentToMarkdown(d) {
  let doc = d.json;
  if (typeof doc === 'string') { try { doc = JSON.parse(doc); } catch (_) { doc = null; } }
  const title = d.title || d.name || '';
  if (!doc || typeof doc !== 'object') return `# ${title}\n\n${d.plain || ''}`;
  const text = (n) => (n.type === 'text' ? n.text || '' : n.type === 'hardBreak' ? '\n' : (n.content || []).map(text).join(''));
  const block = (n, depth = 0) => {
    switch (n.type) {
      case 'heading': return `${'#'.repeat(Math.min(4, ((n.attrs && n.attrs.level) || 1) + 1))} ${text(n)}`;
      case 'paragraph': return text(n);
      case 'bulletList': return (n.content || []).map((li) => `${'  '.repeat(depth)}- ${(li.content || []).map((c) => block(c, depth + 1)).join('\n').trim()}`).join('\n');
      case 'orderedList': return (n.content || []).map((li, i) => `${'  '.repeat(depth)}${i + 1}. ${(li.content || []).map((c) => block(c, depth + 1)).join('\n').trim()}`).join('\n');
      case 'table': return tableMd((n.content || []).map((tr) => (tr.content || []).map((td) => (td.content || []).map((c) => block(c, depth)).join('\n'))));
      case 'codeBlock': case 'blockquote': return (n.content || []).map((c) => block(c, depth)).join('\n');
      default: return n.content ? n.content.map((c) => block(c, depth)).join('\n') : text(n);
    }
  };
  return `# ${title}\n\n${(doc.content || []).map((c) => block(c)).join('\n\n')}`;
}

/** Backlog Wiki (get_wiki): content in Markdown, or Backlog notation (* heading, |a|b|h tables, - / + lists). */
function backlogWikiToMarkdown(w) {
  const content = String(w.content || '').replace(/\r\n?/g, '\n');
  const backlogNotation = /^\*{1,4} \S/m.test(content) || /^\|.*\|h\s*$/m.test(content) || /&br;/.test(content);
  if (!backlogNotation) return `# ${w.name || ''}\n\n${content}`;
  const lines = content.split('\n'); const out = []; let table = [];
  const flush = () => { if (table.length) { out.push('', tableMd(table), ''); table = []; } };
  for (const l of lines) {
    const t = /^\|(.*)\|(h?)\s*$/.exec(l);
    if (t) { table.push(t[1].split('|').map((c) => c.replace(/&br;/g, '\n').trim())); continue; }
    flush();
    const h = /^(\*{1,4}) (.*)$/.exec(l);
    if (h) out.push(`${'#'.repeat(Math.min(4, h[1].length + 1))} ${h[2]}`);
    else if (/^\++ /.test(l)) out.push(l.replace(/^(\++) /, (m, p) => `${'  '.repeat(p.length - 1)}1. `));
    else if (/^-+ /.test(l)) out.push(l.replace(/^(-+) /, (m, p) => `${'  '.repeat(p.length - 1)}- `));
    else out.push(l.replace(/&br;/g, '\n'));
  }
  flush();
  return `# ${w.name || ''}\n\n${out.join('\n')}`;
}

/** Is this JSON a Backlog document / wiki? → Markdown, else null. Accepts the MCP response or { document } / { wiki } wrappers. */
function backlogJsonToMarkdown(data) {
  const d = data && (data.document || data.wiki || data);
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  if ((d.json !== undefined || d.plain !== undefined) && (d.title !== undefined || d.id !== undefined)) return backlogDocumentToMarkdown(d);
  if (typeof d.content === 'string' && (d.name !== undefined || d.projectId !== undefined)) return backlogWikiToMarkdown(d);
  return null;
}

module.exports = { unzip, docxToMarkdown, htmlToMarkdown, odsSheets, backlogDocumentToMarkdown, backlogWikiToMarkdown, backlogJsonToMarkdown, tableMd };
