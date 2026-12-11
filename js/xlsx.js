// 엑셀 파일(.xlsx)을 바깥 라이브러리 없이 만든다. 브라우저와 Node 양쪽에서 돈다.
//
// makeXlsx(sheets) → Uint8Array
//   sheets: [{ name, cols, rows, freeze, filter, merges, titles, portrait }]
//     cols     열 너비(글자 수) 배열
//     rows     줄 배열. 한 줄은 칸 배열이고, 칸은 값이거나 { v: 값, s: 꾸밈 } 이다.
//              값은 글자, 숫자, Date(날짜만 쓴다), null. 꾸밈은 { bold, color, fill, fmt, align, wrap, border } 이다.
//              border 는 'thin'(가는 테두리) 또는 'edge'(윗선만 굵게, 묶음이 바뀌는 줄).
//     freeze   { rows, cols } 만큼 틀을 고정한다
//     filter   참이면 첫 줄에 자동 필터를 건다
//     merges   합칠 범위 배열(예: 'D5:G5')
//     titles   참이면 인쇄할 때 첫 줄을 쪽마다 되풀이한다
//     portrait 참이면 세로로 인쇄한다(기본은 가로)

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const FONT = '맑은 고딕';
const DATE_FORMAT = 'yyyy-mm-dd';

// XML 에 넣을 수 없는 글자(제어 문자)는 빼고, 뜻이 있는 기호는 바꿔 적는다.
function esc(text) {
  let out = '';
  for (const ch of String(text)) {
    const n = ch.codePointAt(0);
    if (n < 32 && n !== 9 && n !== 10 && n !== 13) continue;
    if (n === 0xfffe || n === 0xffff) continue;
    out += { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] || ch;
  }
  return out;
}

// 0 → A, 25 → Z, 26 → AA
export function colName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/* ---------- 꾸밈(styles.xml) ---------- */
const edge = (tag, style, color) => (style ? `<${tag} style="${style}"><color rgb="FF${color}"/></${tag}>` : `<${tag}/>`);

function borderXml(kind) {
  if (!kind) return '<border><left/><right/><top/><bottom/><diagonal/></border>';
  const top = kind === 'edge' ? edge('top', 'medium', '6B7280') : edge('top', 'thin', 'D0D5DB');
  return `<border>${edge('left', 'thin', 'D0D5DB')}${edge('right', 'thin', 'D0D5DB')}${top}${edge('bottom', 'thin', 'D0D5DB')}<diagonal/></border>`;
}

function styleBook() {
  const fonts = [];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = [];
  const formats = [];
  const xfs = [];
  const known = new Map();
  const at = (list, xml) => {
    const i = list.indexOf(xml);
    return i >= 0 ? i : list.push(xml) - 1;
  };

  const id = (s = {}) => {
    const key = [s.bold ? 1 : 0, s.color || '', s.fill || '', s.fmt || '', s.align || '', s.wrap ? 1 : 0, s.border || ''].join('|');
    if (known.has(key)) return known.get(key);
    const font = at(fonts, `<font>${s.bold ? '<b/>' : ''}<sz val="10"/><color rgb="FF${s.color || '000000'}"/><name val="${FONT}"/><family val="2"/><charset val="129"/></font>`);
    const fill = s.fill ? at(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const border = at(borders, borderXml(s.border));
    const format = s.fmt ? 164 + at(formats, s.fmt) : 0;
    const align = `<alignment${s.align ? ` horizontal="${s.align}"` : ''} vertical="center"${s.wrap ? ' wrapText="1"' : ''}/>`;
    xfs.push(`<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`);
    known.set(key, xfs.length - 1);
    return xfs.length - 1;
  };
  id(); // 0번은 아무 꾸밈이 없는 기본 모양이어야 한다

  const xml = () => `${XML}<styleSheet xmlns="${MAIN}">${
    formats.length ? `<numFmts count="${formats.length}">${formats.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(code)}"/>`).join('')}</numFmts>` : ''
  }<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  return { id, xml };
}

/* ---------- 글자 모음(sharedStrings.xml) ---------- */
function stringBook() {
  const list = [];
  const index = new Map();
  let uses = 0;
  return {
    id(text) {
      uses += 1;
      if (!index.has(text)) {
        index.set(text, list.length);
        list.push(text);
      }
      return index.get(text);
    },
    xml: () => `${XML}<sst xmlns="${MAIN}" count="${uses}" uniqueCount="${list.length}">${list.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join('')}</sst>`,
  };
}

/* ---------- 시트 한 장 ---------- */
function sheetXml(sheet, index, styles, strings) {
  const rows = sheet.rows;
  const cols = sheet.cols || [];
  const width = Math.max(1, cols.length, ...rows.map((row) => row.length));
  const lastCell = `${colName(width - 1)}${Math.max(1, rows.length)}`;

  const body = rows.map((row, r) => {
    const cells = row.map((cell, c) => {
      const bare = cell == null || typeof cell !== 'object' || cell instanceof Date;
      const value = bare ? cell : cell.v;
      const look = (bare ? null : cell.s) || {};
      const ref = `${colName(c)}${r + 1}`;
      if (value instanceof Date) {
        const s = styles.id(look.fmt ? look : { ...look, fmt: DATE_FORMAT });
        return `<c r="${ref}" s="${s}"><v>${Math.round(value.getTime() / 864e5) + 25569}</v></c>`;
      }
      const s = styles.id(look);
      if (value == null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return s ? `<c r="${ref}" s="${s}"/>` : '';
      if (typeof value === 'number') return `<c r="${ref}" s="${s}"><v>${value}</v></c>`;
      return `<c r="${ref}" s="${s}" t="s"><v>${strings.id(String(value))}</v></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');

  const fr = (sheet.freeze && sheet.freeze.rows) || 0;
  const fc = (sheet.freeze && sheet.freeze.cols) || 0;
  const active = fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight';
  const pane = fr || fc
    ? `<pane${fc ? ` xSplit="${fc}"` : ''}${fr ? ` ySplit="${fr}"` : ''} topLeftCell="${colName(fc)}${fr + 1}" activePane="${active}" state="frozen"/>`
    : '';
  const merges = sheet.merges || [];

  return `${XML}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastCell}"/>`
    + `<sheetViews><sheetView${index === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>`
    + '<sheetFormatPr defaultRowHeight="16.5"/>'
    + (cols.length ? `<cols>${cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '')
    + `<sheetData>${body}</sheetData>`
    + (sheet.filter && rows.length ? `<autoFilter ref="A1:${lastCell}"/>` : '')
    + (merges.length ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '')
    + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>'
    + `<pageSetup paperSize="9" orientation="${sheet.portrait ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

/* ---------- 묶기(zip, 압축 없이 담기만 한다) ---------- */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files) {
  const encoder = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const local = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.text);
    const crc = crc32(data);

    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);          // 푸는 데 필요한 판
    head.setUint16(8, 0, true);           // 0 = 압축 없이 담기
    head.setUint16(10, time, true);
    head.setUint16(12, date, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    local.push(new Uint8Array(head.buffer), name, data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);    // 이 파일이 시작하는 자리
    central.push(new Uint8Array(entry.buffer), name);

    offset += 30 + name.length + data.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const parts = [...local, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/* ---------- 파일 하나로 ---------- */
export function makeXlsx(sheets) {
  const styles = styleBook();
  const strings = stringBook();
  const quoted = (name) => `'${name.replace(/'/g, "''")}'`;

  const sheetFiles = sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(sheet, i, styles, strings) }));

  const names = sheets.flatMap((sheet, i) => {
    const width = Math.max(1, (sheet.cols || []).length, ...sheet.rows.map((row) => row.length));
    const out = [];
    if (sheet.filter && sheet.rows.length) {
      out.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(quoted(sheet.name))}!$A$1:$${colName(width - 1)}$${sheet.rows.length}</definedName>`);
    }
    if (sheet.titles) out.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(quoted(sheet.name))}!$1:$1</definedName>`);
    return out;
  });

  const workbook = `${XML}<workbook xmlns="${MAIN}" xmlns:r="${DOC_REL}"><bookViews><workbookView activeTab="0"/></bookViews>`
    + `<sheets>${sheets.map((sheet, i) => `<sheet name="${esc(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>`
    + (names.length ? `<definedNames>${names.join('')}</definedNames>` : '')
    + '</workbook>';

  const workbookRels = `${XML}<Relationships xmlns="${PKG}/relationships">`
    + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${DOC_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${sheets.length + 1}" Type="${DOC_REL}/styles" Target="styles.xml"/>`
    + `<Relationship Id="rId${sheets.length + 2}" Type="${DOC_REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;

  const contentTypes = `${XML}<Types xmlns="${PKG}/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/>`
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/>`).join('')
    + `<Override PartName="/xl/styles.xml" ContentType="${SHEET_TYPE}.styles+xml"/>`
    + `<Override PartName="/xl/sharedStrings.xml" ContentType="${SHEET_TYPE}.sharedStrings+xml"/></Types>`;

  const rootRels = `${XML}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${DOC_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  // 시트를 먼저 만들어야 꾸밈과 글자 모음이 다 찬다. 그래서 styles, sharedStrings 는 여기서 뽑는다.
  return zip([
    { name: '[Content_Types].xml', text: contentTypes },
    { name: '_rels/.rels', text: rootRels },
    { name: 'xl/workbook.xml', text: workbook },
    { name: 'xl/_rels/workbook.xml.rels', text: workbookRels },
    ...sheetFiles,
    { name: 'xl/styles.xml', text: styles.xml() },
    { name: 'xl/sharedStrings.xml', text: strings.xml() },
  ]);
}
