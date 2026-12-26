// Pembuat file .xlsx sederhana tanpa dependensi
import zlib from 'node:zlib';
import { getEnrichedProducts, listPurchaseOrders, getDashboardSummary } from './tools.mjs';

export const REPORT_TYPES = { laporan: 'Laporan stok lengkap', stok: 'Daftar stok', kritis: 'Stok kritis dan reorder', po: 'Purchase Order' };

const esc = (v) => String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const sheetXml = (rows) => '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="12" width="22" customWidth="1"/></cols><sheetData>'
  + rows.map((r) => `<row>${r.map((v) => (Number.isFinite(v) ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t>${esc(v ?? '')}</t></is></c>`)).join('')}</row>`).join('')
  + '</sheetData></worksheet>';

function zip(files) {
  const locals = []; const central = []; let offset = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name); const data = Buffer.from(text); const crc = zlib.crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(h, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

function workbook(sheets) {
  const ns = 'http://schemas.openxmlformats.org';
  const head = '<?xml version="1.0" encoding="UTF-8"?>';
  const ct = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${ct}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s[0])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${ns}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s[1])]),
  ]);
}

const productRows = (list) => [
  ['SKU', 'Nama', 'Kategori', 'Supplier', 'Stok', 'ROP', 'Safety Stock', 'EOQ', 'Status', 'Nilai Stok'],
  ...list.map((p) => [p.sku, p.name, p.category, p.supplier_name, p.current_stock, p.rop, p.safety_stock, p.eoq, p.status, p.stock_value]),
];

export async function buildReport(type) {
  const all = () => getEnrichedProducts({ sortBy: 'urgency' });
  const risk = async () => ['Stok Kritis', productRows(await getEnrichedProducts({ status: 'AT_RISK', sortBy: 'urgency' }))];
  const po = async () => ['Purchase Order', [
    ['No PO', 'Supplier', 'Status', 'Dibuat', 'SKU', 'Jumlah'],
    ...(await listPurchaseOrders()).flatMap((o) => o.items.map((i) => [o.id, o.supplier_name, o.status, o.created_at, i.sku, i.quantity ?? i.qty])),
  ]];
  const summary = async () => {
    const rows = [['Ringkasan', 'Nilai'], ['Dibuat', new Date().toISOString()]];
    for (const [k, v] of Object.entries(await getDashboardSummary())) if (typeof v !== 'object') rows.push([k, v]);
    return ['Ringkasan', rows];
  };
  if (type === 'stok') return workbook([['Stok', productRows(await all())]]);
  if (type === 'kritis') return workbook([await risk()]);
  if (type === 'po') return workbook([await po()]);
  return workbook([await summary(), await risk(), ['Semua Stok', productRows(await all())], await po()]);
}
