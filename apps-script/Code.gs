/**
 * JASTIP IBISYU — Apps Script backend (draft)
 * Kompatibel dengan struktur lama:
 * Pesanan A:K = Waktu, Nama, WhatsApp, Alamat, Rincian, Total,
 * Jenis Lokasi, Status Bayar, No Pesanan, Status Pesanan, No Resi.
 * Katalog A:H = id, tipe, kategori, nama, harga, stok, foto, keterangan
 *
 * Pasang hanya setelah spreadsheet dicadangkan dan uji di salinan.
 */

const CONFIG = {
  SHEET_ORDERS: 'Pesanan',
  SHEET_CATALOG: 'Katalog',
  SHEET_REVIEWS: 'Ulasan',
  ORDER_HEADERS: ['Waktu', 'Nama Pembeli', 'WhatsApp', 'Alamat', 'Rincian', 'Total', 'Jenis Lokasi', 'Status Bayar', 'No Pesanan', 'Status Pesanan', 'No Resi'],
  REVIEW_HEADERS: ['Waktu', 'Nama Pembeli', 'Rating', 'Isi Ulasan', 'Tampilkan'],
  INITIAL_ORDER_STATUS: 'MENUNGGU PERHITUNGAN ONGKIR',
  MAX_ITEMS_PER_ORDER: 50,
  MAX_REVIEW_LENGTH: 1000
};

function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const action = String((e && e.parameter && e.parameter.action) || '').trim().toLowerCase();

    if (action === 'cek_pesanan') {
      return json_({ status: 'sukses', pesanan: findOrders_(ss, (e.parameter.q || '').trim()) });
    }

    const pengaturan = readSettings_(ss);
    const katalog = readCatalog_(ss);
    const ulasan = readReviews_(ss);
    return json_({ status: 'sukses', pengaturan, katalog, ulasan });
  } catch (err) {
    return json_({ status: 'error', message: safeMessage_(err) });
  }
}

function doPost(e) {
  let lock;
  try {
    if (!e || !e.postData || !e.postData.contents) throw new Error('Data pesanan kosong.');
    const body = JSON.parse(e.postData.contents);
    if (!body || typeof body !== 'object') throw new Error('Format data tidak valid.');

    if (String(body.action || '').toLowerCase() === 'ulasan') {
      return json_(saveReview_(body));
    }

    lock = LockService.getScriptLock();
    lock.waitLock(15000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const orderNo = String(body.no_invoice || '').trim();
    if (!/^ORD-[A-Z0-9-]{6,40}$/i.test(orderNo)) throw new Error('Nomor pesanan tidak valid.');

    const orderSheet = getOrCreateSheet_(ss, CONFIG.SHEET_ORDERS);
    ensureOrderColumns_(orderSheet);

    // Idempotensi: pengiriman ulang dengan nomor pesanan sama tidak membuat order kedua.
    const lastRow = orderSheet.getLastRow();
    if (lastRow >= 2) {
      const ids = orderSheet.getRange(2, 9, lastRow - 1, 1).getDisplayValues().flat();
      const existingIndex = ids.findIndex(v => String(v).trim() === orderNo);
      if (existingIndex !== -1) {
        return json_({ status: 'sukses', duplikat: true, no_invoice: orderNo });
      }
    }

    const nama = cleanText_(body.nama, 120);
    const wa = cleanText_(body.wa, 30);
    const alamat = cleanText_(body.alamat, 1000);
    const rincian = cleanText_(body.rincian, 10000);
    const jenisLokasi = cleanText_(body.jenisLokasi, 120);
    const total = Number(body.total);
    if (!nama || !wa || !alamat || !rincian) throw new Error('Nama, WhatsApp, alamat, dan rincian wajib diisi.');
    if (!Number.isFinite(total) || total < 0) throw new Error('Total pesanan tidak valid.');

    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length || items.length > CONFIG.MAX_ITEMS_PER_ORDER) throw new Error('Daftar barang tidak valid.');

    const catalogSheet = ss.getSheetByName(CONFIG.SHEET_CATALOG);
    if (!catalogSheet) throw new Error('Sheet Katalog tidak ditemukan.');
    const catalogValues = catalogSheet.getDataRange().getValues();
    const stockChanges = validateAndAggregateReadyStock_(items, catalogValues);

    // Tulis pesanan dan stok setelah seluruh item READY lolos validasi.
    const newRow = orderSheet.getLastRow() + 1;
    orderSheet.getRange(newRow, 1, 1, 10).setValues([[
      new Date(), nama, "'" + wa, alamat, rincian, total, jenisLokasi,
      'MENUNGGU PEMBAYARAN', orderNo, CONFIG.INITIAL_ORDER_STATUS, ''
    ]]);

    try {
      stockChanges.forEach(change => {
        catalogSheet.getRange(change.row, 6).setValue(change.newStock);
      });
    } catch (stockError) {
      // Batalkan baris pesanan jika perubahan stok gagal.
      orderSheet.deleteRow(newRow);
      throw stockError;
    }

    return json_({ status: 'sukses', duplikat: false, no_invoice: orderNo });
  } catch (err) {
    return json_({ status: 'error', message: safeMessage_(err) });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

function validateAndAggregateReadyStock_(items, catalogValues) {
  const catalogById = new Map();
  for (let i = 1; i < catalogValues.length; i++) {
    const id = String(catalogValues[i][0] || '').trim();
    if (id) catalogById.set(id, { row: i + 1, type: String(catalogValues[i][1] || '').trim().toUpperCase(), stock: catalogValues[i][5] });
  }

  const requested = new Map();
  items.forEach(item => {
    const qty = Number(item && item.qty);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 999) throw new Error('Jumlah barang tidak valid.');
    if (String(item.jenis || '').trim().toUpperCase() !== 'READY' || String(item.id || '') === 'TITIP') return;

    const id = String(item.id || '').trim();
    const product = catalogById.get(id);
    if (!product || product.type !== 'READY') throw new Error('Produk Ready Stock tidak ditemukan atau sudah tidak aktif.');
    const previous = requested.get(id) || { row: product.row, stock: product.stock, qty: 0 };
    previous.qty += qty;
    requested.set(id, previous);
  });

  const changes = [];
  requested.forEach((entry, id) => {
    const raw = entry.stock;
    const marker = String(raw == null ? '' : raw).trim().toUpperCase();
    if (marker === 'UNLIMITED' || marker === '-') return;
    if (marker === '') throw new Error('Stok produk ' + id + ' belum diatur. Hubungi admin.');
    const stock = Number(raw);
    if (!Number.isFinite(stock) || stock < 0) throw new Error('Data stok produk ' + id + ' tidak valid.');
    if (stock < entry.qty) throw new Error('Stok tidak mencukupi untuk produk ' + id + '. Sisa stok: ' + stock + '.');
    changes.push({ row: entry.row, newStock: stock - entry.qty });
  });
  return changes;
}

function saveReview_(body) {
  const nama = cleanText_(body.nama, 120);
  const komentar = cleanText_(body.komentar, CONFIG.MAX_REVIEW_LENGTH);
  const rating = Number(body.rating);
  if (!nama || !komentar) throw new Error('Nama dan ulasan wajib diisi.');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('Rating harus antara 1 sampai 5.');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getOrCreateSheet_(ss, CONFIG.SHEET_REVIEWS);
  if (sheet.getLastRow() === 0) sheet.appendRow(CONFIG.REVIEW_HEADERS);
  sheet.appendRow([new Date(), nama, rating, komentar, 'MENUNGGU']);
  return { status: 'sukses', tipe: 'ulasan' };
}

function readSettings_(ss) {
  const sheet = ss.getSheetByName('Pengaturan');
  if (!sheet || sheet.getLastRow() < 2) return {};
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues();
  const result = {};
  rows.forEach(([key, value]) => { if (key) result[String(key).trim()] = value; });
  return result;
}

function readCatalog_(ss) {
  const sheet = ss.getSheetByName(CONFIG.SHEET_CATALOG);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues().map(row => ({
    id: row[0], tipe: row[1], kategori: row[2], nama: row[3],
    harga: row[4], stok: row[5], foto: row[6], keterangan: row[7]
  }));
}

function readReviews_(ss) {
  const sheet = ss.getSheetByName(CONFIG.SHEET_REVIEWS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues()
    .filter(row => String(row[4] || '').trim().toUpperCase() === 'YA')
    .map(row => ({ nama: row[1], rating: row[2], komentar: row[3] }));
}

function findOrders_(ss, query) {
  if (!query) return [];
  const sheet = ss.getSheetByName(CONFIG.SHEET_ORDERS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  ensureOrderColumns_(sheet);
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 11).getValues();
  const q = query.replace(/^'+/, '').trim().toLowerCase();
  const isOrderNo = q.startsWith('ord-');
  const matches = rows.filter(row => {
    const orderNo = String(row[8] || '').trim().toLowerCase();
    const phone = String(row[2] || '').replace(/^'+/, '').replace(/[\s-]/g, '').toLowerCase();
    return isOrderNo ? orderNo === q : phone === q.replace(/[\s-]/g, '');
  }).slice(-5).reverse();

  return matches.map(row => ({
    no_invoice: String(row[8] || ''),
    status: String(row[9] || CONFIG.INITIAL_ORDER_STATUS),
    waktu: row[0] instanceof Date ? row[0].toISOString() : String(row[0] || ''),
    nama: String(row[1] || ''),
    rincian: String(row[4] || ''),
    total: Number(row[5]) || 0,
    no_resi: String(row[10] || '')
  }));
}

function ensureOrderColumns_(sheet) {
  const required = CONFIG.ORDER_HEADERS;
  const currentLastCol = Math.max(sheet.getLastColumn(), 7);
  const current = sheet.getRange(1, 1, 1, currentLastCol).getDisplayValues()[0];
  // Kolom A:G dan H (Status Bayar) dipertahankan; I:K adalah No Pesanan, Status Pesanan, No Resi.
  required.slice(7).forEach((header, index) => {
    const col = 8 + index;
    if (!current[col - 1]) sheet.getRange(1, col).setValue(header);
  });
}

function getOrCreateSheet_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function cleanText_(value, maxLength) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLength);
}

function safeMessage_(err) {
  return String(err && err.message ? err.message : err).slice(0, 300);
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
