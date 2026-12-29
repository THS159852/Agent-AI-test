#!/usr/bin/env node
'use strict';
/**
 * Write generated test cases into the testcase template (default: ../templates/template_testcase.xlsx).
 *
 *   node scripts/export-testcases.js --cases <cases.json> --out <file.xlsx> [--template <xlsx>] [--sheet Happycase] [--no-excel]
 *   --no-check: skip the text check (check-testcase-text.js) that runs on the output file after the export (warn only)
 *   Full file (only when the user asks): --cases happycase_N.xlsx,edgecase_N.xlsx,negativecase_N.xlsx --sheet "Full testcase"
 *     → reads the reviewed files (rows 21.., columns B..R, yellow highlight kept) in that order, adds no case.
 *
 * cases.json (UTF-8):
 * {
 *   "sheet": "Happycase",                     // sheet name in the output (the template's test sheet is renamed)
 *   "cases": [ { "system": "Backend API", "screen": "/api/...", "viewpoint": "+ API: POST /api/...\n+ DB: ...",
 *                "detail": "Happy case - partner server\nID: OW-HP-001\nPriority: P0", "preconditions": "+ ...",
 *                "case": "Verify ...", "step": "1. ...", "data": "POST /api/... | body: {...}",
 *                "expected": "BE: ...\nDB: ...", "note": "+ Type: Happy case\n...", "highlight": false } ],
 *   "accounts": [ { "code": "PP", "login": "1234", "type": "...", "kind": "1", "term": "1", "uid": "...", "usedIn": "HP-001", "note": "..." } ],
 *   "accountsTitle": "Test accounts (local) - login: set the session cookie"
 * }
 * Template layout: header row 20, data from row 21, column A = =ROW()-20 (kept), rows up to the
 * "※この行以降は削除禁止" row. The summary formulas count rows 20..80: more than 60 cases → rows are inserted inside that range so they grow.
 * Windows + Excel: written through Excel (charts, formulas, validations kept). Otherwise ExcelJS (charts dropped — warned).
 * Text cells are written as text (a value starting with "+" or "=" never becomes a formula).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const COLS = { system: 'B', screen: 'C', viewpoint: 'D', detail: 'E', preconditions: 'F', case: 'G', step: 'N', data: 'O', expected: 'P', note: 'R' };
const ACC = { code: 'B', login: 'C', type: 'D', kind: 'E', term: 'F', uid: 'G', usedIn: 'H', note: 'I' };

function args() {
  const a = process.argv.slice(2); const o = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
  return o;
}

function excelAvailable() {
  if (process.platform !== 'win32') return false;
  try { execFileSync('powershell.exe', ['-NoProfile', '-Command', '$e=New-Object -ComObject Excel.Application;$e.Quit()'], { stdio: 'ignore', timeout: 60000 }); return true; } catch (_) { return false; }
}

const PS = String.raw`
param([string]$tpl, [string]$out, [string]$json)
$ErrorActionPreference = 'Stop'
$d = Get-Content -LiteralPath $json -Raw -Encoding UTF8 | ConvertFrom-Json
Copy-Item -LiteralPath $tpl -Destination $out -Force
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.AskToUpdateLinks = $false
try {
  $wb = $xl.Workbooks.Open($out, 0)
  $ws = $null
  foreach ($s in $wb.Worksheets) { if ($s.Range('A20').Text -eq 'No' -and $s.Range('G20').Text -like 'Case*') { $ws = $s; break } }
  if (-not $ws) { throw 'No testcase sheet (header "No" in A20, "Case1" in G20) in the template' }
  if ($d.sheet -and $ws.Name -ne $d.sheet) { $ws.Name = $d.sheet }
  $stop = 0
  for ($r = 21; $r -le 2000; $r++) { if ([string]$ws.Cells.Item($r, 1).Text -like '*削除禁止*') { $stop = $r; break } }
  if ($stop -eq 0) { $stop = 84 }
  $cap = $stop - 21
  $n = @($d.cases).Count
  # the summary formulas (Items, OK, NG, ...) count rows 20..80 only: keep every case inside that range
  $fEnd = 80
  if ((20 + $n) -gt $fEnd) {
    $add = (20 + $n) - $fEnd
    $ws.Range("A80:A$(79 + $add)").EntireRow.Insert(-4121, 0) | Out-Null   # inside the summary ranges (…:80) so they grow
    $stop += $add
  }
  $cols = $d.cols
  $i = 0
  foreach ($c in $d.cases) {
    $row = 21 + $i
    $ws.Range("A$row").Formula = '=ROW()-20'
    foreach ($p in $cols.PSObject.Properties) {
      $v = $c.($p.Name)
      $cell = $ws.Range("$($p.Value)$row")
      $cell.NumberFormat = '@'
      if ($v -ne $null) { $cell.Value2 = [string]$v } else { $cell.Value2 = '' }
    }
    if ($c.highlight) { $ws.Range("B$($row):R$($row)").Interior.Color = 65535 }
    $i++
  }
  if ($d.accounts) {
    $ta = $null; foreach ($s in $wb.Worksheets) { if ($s.Name -like 'Test accounts*') { $ta = $s } }
    if ($ta) {
      if ($d.accountsTitle) { $ta.Range('A1').Value2 = [string]$d.accountsTitle }
      $j = 0
      foreach ($a in $d.accounts) {
        $row = 4 + $j
        $ta.Range("A$row").Formula = '=ROW()-3'
        foreach ($p in $d.acc.PSObject.Properties) { $cell = $ta.Range("$($p.Value)$row"); $cell.NumberFormat = '@'; $v = $a.($p.Name); if ($v -ne $null) { $cell.Value2 = [string]$v } else { $cell.Value2 = '' } }
        $j++
      }
    }
  }
  $ws.Activate(); $ws.Range('A21').Select() | Out-Null
  $wb.Save(); $wb.Close($false)
  "rows=$n"
} finally { $xl.Quit(); [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null }
`;

// ExcelJS shares the style objects loaded from a file between cells: assigning cell.fill / font / alignment / border
// directly can change other cells too. Always assign a cloned style.
function setStyle(cell, patch) {
  const st = JSON.parse(JSON.stringify(cell.style || {}));
  Object.assign(st, patch);
  cell.style = st;
}

function loadExcelJS() {
  // ExcelJS: from the playwright-runtest-evidences skill (sibling folder or ~/.claude/skills), else a normal install
  const tries = [path.join(__dirname, '..', '..', 'playwright-runtest-evidences', 'lib', 'deps'), path.join(os.homedir(), '.claude', 'skills', 'playwright-runtest-evidences', 'lib', 'deps')];
  for (const t of tries) { try { return require(t).loadExcel(); } catch (_) { /* next */ } }
  try { return require('exceljs'); } catch (_) { throw new Error('ExcelJS not found: install the playwright-runtest-evidences skill or run "npm i exceljs"'); }
}

async function readCasesFromXlsx(file) {
  const ExcelJS = loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  let ws = null;
  wb.eachSheet((s) => { if (!ws && s.getCell('A20').text === 'No' && /^Case/.test(s.getCell('G20').text)) ws = s; });
  if (!ws) throw new Error(`${file}: no testcase sheet (A20 "No", G20 "Case1")`);
  const txt = (c) => { const v = c.value; if (v == null) return ''; if (v.richText) return v.richText.map((x) => x.text).join(''); if (v.formula || v.sharedFormula) return v.result == null ? '' : String(v.result); return String(v.text != null ? v.text : v); };
  const out = [];
  for (let r = 21; r <= ws.rowCount; r++) {
    if (/削除禁止/.test(ws.getCell(`A${r}`).text)) break;
    const c = {};
    for (const [k, col] of Object.entries(COLS)) c[k] = txt(ws.getCell(`${col}${r}`));
    if (!c.case && !c.detail && !c.screen) continue;
    const fg = ws.getCell(`G${r}`).fill;
    c.highlight = !!(fg && fg.fgColor && /FFFF00$/i.test(fg.fgColor.argb || ''));
    out.push(c);
  }
  return out;
}

async function viaExcelJS(tpl, out, d) {
  const ExcelJS = loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tpl);
  let ws = null;
  wb.eachSheet((s) => { if (!ws && s.getCell('A20').text === 'No' && /^Case/.test(s.getCell('G20').text)) ws = s; });
  if (!ws) throw new Error('No testcase sheet (A20 "No", G20 "Case1") in the template');
  if (d.sheet) ws.name = d.sheet;
  d.cases.forEach((c, i) => {
    const row = 21 + i;
    ws.getCell(`A${row}`).value = { formula: 'ROW()-20' };
    for (const [k, col] of Object.entries(COLS)) ws.getCell(`${col}${row}`).value = c[k] == null ? null : String(c[k]);
    if (c.highlight) for (const col of 'BCDEFGHIJKLMNOPQR') setStyle(ws.getCell(`${col}${row}`), { fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } } });
  });
  if (d.accounts) {
    const ta = wb.worksheets.find((s) => /^Test accounts/.test(s.name));
    if (ta) {
      if (d.accountsTitle) ta.getCell('A1').value = d.accountsTitle;
      d.accounts.forEach((a, j) => { ta.getCell(`A${4 + j}`).value = { formula: 'ROW()-3' }; for (const [k, col] of Object.entries(ACC)) ta.getCell(`${col}${4 + j}`).value = a[k] == null ? null : String(a[k]); });
    }
  }
  await wb.xlsx.writeFile(out);
  return `rows=${d.cases.length} (ExcelJS: charts of the summary sheets are not kept; rows beyond the template's data area are not added to its summary formulas)`;
}

(async () => {
  const o = args();
  if (!o.cases || !o.out) { console.error('Usage: node scripts/export-testcases.js --cases <cases.json | a.xlsx,b.xlsx,c.xlsx> --out <file.xlsx> [--template <xlsx>] [--sheet <name>] [--no-excel]'); process.exit(1); }
  const tpl = path.resolve(o.template || path.join(__dirname, '..', 'templates', 'template_testcase.xlsx'));
  const out = path.resolve(o.out);
  const srcs = String(o.cases).split(',').map((x) => path.resolve(x.trim())).filter(Boolean);
  let d;
  if (srcs.every((x) => /\.xlsx$/i.test(x))) {
    d = { cases: [] };
    for (const x of srcs) d.cases.push(...(await readCasesFromXlsx(x)));
  } else if (srcs.length === 1) d = JSON.parse(fs.readFileSync(srcs[0], 'utf8').replace(/^\uFEFF/, ''));
  else { d = { cases: [] }; for (const x of srcs) { const j = JSON.parse(fs.readFileSync(x, 'utf8').replace(/^\uFEFF/, '')); d.cases.push(...j.cases); if (j.accounts && !d.accounts) { d.accounts = j.accounts; d.accountsTitle = j.accountsTitle; } } }
  if (o.sheet) d.sheet = o.sheet;
  if (!Array.isArray(d.cases) || !d.cases.length) throw new Error('cases.json has no cases');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  let msg;
  if (!o['no-excel'] && excelAvailable()) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tcexport-'));
    const ps = path.join(tmp, 'export.ps1'); const js = path.join(tmp, 'data.json');
    fs.writeFileSync(ps, '\uFEFF' + PS, 'utf8');
    fs.writeFileSync(js, JSON.stringify({ ...d, cols: COLS, acc: ACC }), 'utf8');
    msg = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps, tpl, out, js], { encoding: 'utf8', timeout: 600000 }).trim();
    fs.rmSync(tmp, { recursive: true, force: true });
  } else msg = await viaExcelJS(tpl, out, d);
  console.log(`✅ ${out}\n   ${msg}`);
  if (!o['no-check']) {
    // text check of the written file (bare codes, non-English text, yellow fill vs Note): warn only, never blocks the export
    const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'check-testcase-text.js'), out], { stdio: 'inherit' });
    if (r.status) console.log('⚠️  Text check found issues (see above): fix them in the cases and export again.');
  }
})().catch((e) => { console.error(`❌ ${e.message}`); process.exit(1); });
