/**
 * JASTIP IBISYU — Apps Script backend
 * Sheet contract:
 * Katalog A:H = ID, TIPE, KATEGORI, NAMA, HARGA, STOK, FOTO, KETERANGAN
 * Pesanan A:K = WAKTU, NAMA, NO WA, ALAMAT, RINCIAN, TOTAL,
 *               JENIS/LOKASI, STATUS BAYAR, NO PESANAN, STATUS PESANAN, NO RESI
 * Ulasan A:E = WAKTU, NAMA CUSTOMER, RATING, ISI ULASAN, TAMPILKAN
 *
 * IMPORTANT:
 * - Install/test on a COPY of the spreadsheet first.
 * - The customer-facing total is an estimate pending admin verification;
 *   shipping, manual TITIP prices, fee and promotions are not trusted as final.
 * - Tracking only accepts an exact ORD- order number (never phone number).
 */

const IBISYU = Object.freeze({
  ORDERS: 'Pesanan',
  CATALOG: 'Katalog',
  SETTINGS: 'Pengaturan',
  REVIEWS: 'Ulasan',
  INITIAL_PAYMENT: 'MENUNGGU KONFIRMASI ADMIN',
  INITIAL_STATUS: 'MENUNGGU VERIFIKASI ADMIN',
  MAX_ITEMS: 50,
  MAX_QTY: 999,
  MAX_NAME: 120,
  MAX_PHONE: 30,
  MAX_ADDRESS: 1000,
  MAX_DETAILS: 10000,
  MAX_REVIEW: 1000
});

function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const action = String(e && e.parameter && e.parameter.action || '').trim().toLowerCase();
    let payload;

    if (action === 'cek_pesanan') {
      const query = String(e.parameter.q || '').trim();
      payload = { status: 'sukses', pesanan: findOrderByNumber_(ss, query) };
    } else {
      payload = {
        status: 'sukses',
        pengaturan: readSettings_(ss),
        katalog: readCatalog_(ss),
        ulasan: readPublicReviews_(ss)
      };
    }
    return jsonGetResponse_(payload, e);
  } catch (err) {
    console.error(err);
    return jsonGetResponse_({ status: 'error', message: safeError_(err) }, e);
  }
}

// JSONP hanya untuk GET yang bersifat baca-saja. Nama callback dibatasi
// agar input URL tidak dapat menyisipkan kode JavaScript.
function jsonGetResponse_(data, e) {
  const callback = String(e && e.parameter && e.parameter.callback || '');
  if (callback) {
    if (!/^[A-Za-z_$][0-9A-Za-z_$\.]{0,80}$/.test(callback)) {
      throw new Error('Callback tidak valid.');
    }
    return ContentService.createTextOutput(callback + '(' + JSON.stringify(data) + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return jsonResponse_(data);
}

function doPost(e) {
  let lock;
  try {
    if (!e || !e.postData || !e.postData.contents) throw new Error('Data yang dikirim kosong.');
    const body = JSON.parse(e.postData.contents);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Format data tidak valid.');

    lock = LockService.getScriptLock();
    lock.waitLock(15000);

    if (String(body.action || '').trim().toLowerCase() === 'ulasan') {
      return jsonResponse_(saveReview_(body));
    }
    return jsonResponse_(saveOrder_(body));
  } catch (err) {
    console.error(err);
    return jsonResponse_({ status: 'error', message: safeError_(err) });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

function saveOrder_(body) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const orderNo = String(body.no_invoice || '').trim().toUpperCase();
  if (!/^ORD-[A-Z0-9-]{6,40}$/.test(orderNo)) throw new Error('Nomor pesanan tidak valid.');

  const sheet = ss.getSheetByName(IBISYU.ORDERS);
  const catalogSheet = ss.getSheetByName(IBISYU.CATALOG);
  if (!sheet || !catalogSheet) throw new Error('Sheet Pesanan atau Katalog tidak ditemukan.');
  ensureOrderColumns_(sheet);

  // Retry dengan ID yang sama harus idempotent dan tidak mengurangi stok dua kali.
  const last = sheet.getLastRow();
  if (last >= 2) {
    const ids = sheet.getRange(2, 9, last - 1, 1).getDisplayValues().flat();
    if (ids.some(v => String(v).trim().toUpperCase() === orderNo)) {
      return { status: 'sukses', duplikat: true, no_invoice: orderNo };
    }
  }

  const nama = cleanText_(body.nama, IBISYU.MAX_NAME);
  const wa = cleanText_(body.wa, IBISYU.MAX_PHONE);
  const alamat = cleanText_(body.alamat, IBISYU.MAX_ADDRESS);
  const rincian = cleanText_(body.rincian, IBISYU.MAX_DETAILS);
  const jenisLokasi = cleanText_(body.jenisLokasi, 200);
  const total = Number(body.total);
  const items = Array.isArray(body.items) ? body.items : [];

  if (!nama || !wa || !alamat || !rincian) throw new Error('Nama, WhatsApp, alamat, dan rincian wajib diisi.');
  if (!/^\+?[0-9][0-9\s-]{7,24}$/.test(wa)) throw new Error('Nomor WhatsApp tidak valid.');
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Estimasi total tidak valid.');
  if (!items.length || items.length > IBISYU.MAX_ITEMS) throw new Error('Daftar barang tidak valid.');

  const catalog = readCatalogIndex_(catalogSheet);
  const stockPlan = validateItemsAndPlanStock_(items, catalog);
  const newRow = sheet.getLastRow() + 1;
  const row = [
    new Date(), safeCell_(nama), "'" + wa, safeCell_(alamat), safeCell_(rincian),
    total, safeCell_(jenisLokasi), IBISYU.INITIAL_PAYMENT, orderNo,
    IBISYU.INITIAL_STATUS, ''
  ];

  // Snapshot stok lama untuk rollback jika salah satu operasi tulis gagal.
  const oldStocks = stockPlan.map(p => ({
    row: p.row,
    value: catalogSheet.getRange(p.row, 6).getValue()
  }));

  sheet.getRange(newRow, 1, 1, 11).setValues([row]);
  try {
    stockPlan.forEach(p => catalogSheet.getRange(p.row, 6).setValue(p.newStock));
    SpreadsheetApp.flush();
  } catch (err) {
    // Best-effort rollback stok dan pesanan agar tidak ada pesanan setengah tersimpan.
    oldStocks.forEach(s => catalogSheet.getRange(s.row, 6).setValue(s.value));
    sheet.getRange(newRow, 1, 1, 11).clearContent();
    SpreadsheetApp.flush();
    throw new Error('Pesanan gagal disimpan; perubahan stok dibatalkan. ' + safeError_(err));
  }

  return {
    status: 'sukses',
    duplikat: false,
    no_invoice: orderNo,
    status_pesanan: IBISYU.INITIAL_STATUS,
    catatan: 'Estimasi total menunggu verifikasi admin dan perhitungan ongkir.'
  };
}

function validateItemsAndPlanStock_(items, catalog) {
  const requested = new Map();

  items.forEach(item => {
    if (!item || typeof item !== 'object') throw new Error('Format barang tidak valid.');
    const qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > IBISYU.MAX_QTY) throw new Error('Jumlah barang tidak valid.');

    const id = String(item.id || '').trim();
    const jenis = String(item.jenis || '').trim().toUpperCase();
    const basePrice = Number(item.basePrice);
    const fee = Number(item.feePerItem || 0);
    if (!Number.isSafeInteger(basePrice) || basePrice < 0 ||
        !Number.isSafeInteger(fee) || fee < 0) throw new Error('Harga barang tidak valid.');

    // TITIP manual memang tidak punya baris katalog. Harganya estimasi dan wajib dicek admin.
    if (id === 'TITIP') {
      if (!String(item.nama || '').trim()) throw new Error('Nama barang titipan wajib diisi.');
      return;
    }

    const product = catalog.get(id);
    if (!product) throw new Error('Produk ' + id + ' tidak ditemukan di katalog.');
    const expectedType = jenis === 'READY' ? 'READY' :
      (jenis === 'LIVE' ? 'LIVE' : (jenis === 'OPEN PO' ? 'PO' : ''));
    if (!expectedType || product.type !== expectedType) {
      throw new Error('Jenis produk ' + id + ' sudah berubah. Muat ulang katalog.');
    }
    if (product.price !== basePrice) {
      throw new Error('Harga produk ' + id + ' telah berubah. Muat ulang katalog sebelum checkout.');
    }

    if (jenis === 'READY') {
      const current = requested.get(id) || { row: product.row, stock: product.stock, qty: 0 };
      current.qty += qty;
      requested.set(id, current);
    }
  });

  const plan = [];
  requested.forEach((entry, id) => {
    const marker = String(entry.stock == null ? '' : entry.stock).trim().toUpperCase();
    if (marker === 'UNLIMITED' || marker === '-') return;
    if (marker === '') throw new Error('Stok produk ' + id + ' belum diatur. Hubungi admin.');
    const stock = Number(entry.stock);
    if (!Number.isSafeInteger(stock) || stock < 0) throw new Error('Data stok produk ' + id + ' tidak valid.');
    if (stock < entry.qty) throw new Error('Stok ' + id + ' tidak mencukupi. Sisa stok: ' + stock + '.');
    plan.push({ row: entry.row, newStock: stock - entry.qty });
  });
  return plan;
}

function saveReview_(body) {
  const nama = cleanText_(body.nama, IBISYU.MAX_NAME);
  const komentar = cleanText_(body.komentar, IBISYU.MAX_REVIEW);
  const rating = Number(body.rating);
  if (!nama || !komentar) throw new Error('Nama dan ulasan wajib diisi.');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('Rating harus antara 1 sampai 5.');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(IBISYU.REVIEWS);
  if (!sheet) {
    sheet = ss.insertSheet(IBISYU.REVIEWS);
    sheet.appendRow(['Waktu', 'Nama CUSTOMER', 'Rating', 'Isi Ulasan', 'Tampilkan']);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Waktu', 'Nama CUSTOMER', 'Rating', 'Isi Ulasan', 'Tampilkan']);
  }
  sheet.appendRow([new Date(), safeCell_(nama), rating, safeCell_(komentar), 'MENUNGGU']);
  return { status: 'sukses', tipe: 'ulasan', moderasi: 'MENUNGGU' };
}

function readSettings_(ss) {
  const sheet = ss.getSheetByName(IBISYU.SETTINGS);
  if (!sheet || sheet.getLastRow() < 2) return {};
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues();
  const result = {};
  values.forEach(row => {
    const key = String(row[0] || '').trim();
    if (key) result[key] = String(row[1] || '').trim();
  });
  return result;
}

function readCatalog_(ss) {
  const sheet = ss.getSheetByName(IBISYU.CATALOG);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues()
    .filter(row => String(row[0] || '').trim())
    .map(row => ({
      id: String(row[0]).trim(),
      tipe: String(row[1] || 'READY').trim().toUpperCase(),
      kategori: String(row[2] || 'Umum').trim(),
      nama: String(row[3] || '').trim(),
      harga: Number(row[4]) || 0,
      stok: String(row[5] == null ? '0' : row[5]).trim(),
      foto: String(row[6] || '').trim(),
      keterangan: String(row[7] || '').trim()
    }));
}

function readCatalogIndex_(sheet) {
  const values = sheet.getDataRange().getValues();
  const map = new Map();
  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][0] || '').trim();
    if (!id) continue;
    map.set(id, {
      row: i + 1,
      type: String(values[i][1] || 'READY').trim().toUpperCase(),
      price: Number(values[i][4]) || 0,
      stock: values[i][5]
    });
  }
  return map;
}

function readPublicReviews_(ss) {
  const sheet = ss.getSheetByName(IBISYU.REVIEWS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues()
    .filter(row => String(row[4] || '').trim().toUpperCase() === 'YA')
    .map(row => ({
      nama: String(row[1] || 'Pelanggan'),
      rating: Number(row[2]) || 5,
      komentar: String(row[3] || '')
    }));
}

function findOrderByNumber_(ss, query) {
  const q = String(query || '').trim().toUpperCase();
  if (!/^ORD-[A-Z0-9-]{6,40}$/.test(q)) return [];
  const sheet = ss.getSheetByName(IBISYU.ORDERS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  ensureOrderColumns_(sheet);
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 11).getValues();
  const found = [];
  values.forEach(row => {
    if (String(row[8] || '').trim().toUpperCase() !== q) return;
    found.push({
      no_invoice: String(row[8] || ''),
      status: String(row[9] || IBISYU.INITIAL_STATUS),
      waktu: row[0] instanceof Date ? row[0].toISOString() : String(row[0] || ''),
      nama: String(row[1] || ''),
      rincian: String(row[4] || ''),
      total: Number(row[5]) || 0,
      no_resi: String(row[10] || '')
    });
  });
  return found.slice(0, 1);
}

function ensureOrderColumns_(sheet) {
  // Jangan mengubah header/isi historis A:H. Lengkapi hanya header kosong I:K.
  const headers = ['No Pesanan', 'Status Pesanan', 'No Resi'];
  headers.forEach((header, index) => {
    const col = 9 + index;
    if (!String(sheet.getRange(1, col).getDisplayValue() || '').trim()) {
      sheet.getRange(1, col).setValue(header);
    }
  });
}

function cleanText_(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim().slice(0, maxLength);
}

function safeCell_(value) {
  const text = String(value == null ? '' : value);
  // Prevent spreadsheet formula injection from customer-supplied strings.
  return /^[=+@\-]/.test(text) ? "'" + text : text;
}

function safeError_(err) {
  return String(err && err.message ? err.message : err).slice(0, 300);
}

function jsonResponse_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
