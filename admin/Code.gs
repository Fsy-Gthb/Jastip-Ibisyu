/**
 * IBISYU ADMIN API — extension for the existing Jastip Ibisyu Apps Script.
 *
 * IMPORTANT SETUP:
 * 1) Set GOOGLE_OAUTH_CLIENT_ID to the Web OAuth Client ID used by the admin page.
 * 2) Keep the allowlist restricted to the four approved admin accounts.
 * 3) Deploy a NEW version of the existing Web App after reviewing this file.
 * 4) Do not change the deployment to public write access. Admin actions require a verified Google ID token.
 *
 * Existing customer GET payload and customer POST actions (ulasan + new order) are preserved.
 */
const IBISYU_ADMIN_CONFIG = {
  GOOGLE_OAUTH_CLIENT_ID: "PASTE_GOOGLE_WEB_CLIENT_ID_HERE",
  ADMIN_EMAILS: [
    "jastipibisyu@gmail.com",
    "dedefusuy96.96@gmail.com",
    "kaisanauli@gmail.com",
    "96dedeyusuf@gmail.com"
  ]
};

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params.action === "admin_health") {
    return jsonOutput_({ status: "ok", service: "Ibisyu Admin API", auth: "Google ID token required for admin actions" });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // Customer storefront payload — retained from the original backend.
  const setSheet = ss.getSheetByName("Pengaturan");
  const setData = setSheet ? setSheet.getDataRange().getValues() : [];
  const pengaturan = {};
  for (let i = 1; i < setData.length; i++) {
    const key = String(setData[i][0] || "").trim();
    const val = setData[i][1];
    if (key) pengaturan[key] = val instanceof Date ? val.toISOString() : String(val || "").trim();
  }

  const katSheet = ss.getSheetByName("Katalog");
  const katData = katSheet ? katSheet.getDataRange().getValues() : [];
  const katalog = [];
  for (let i = 1; i < katData.length; i++) {
    const id = String(katData[i][0] || "").trim();
    if (!id) continue;
    katalog.push({
      id,
      tipe: String(katData[i][1] || "READY").toUpperCase().trim(),
      kategori: String(katData[i][2] || "Umum").trim(),
      nama: String(katData[i][3] || "").trim(),
      harga: Number(katData[i][4]) || 0,
      stok: String(katData[i][5] || "0").trim(),
      foto: String(katData[i][6] || "").trim(),
      keterangan: String(katData[i][7] || "").trim()
    });
  }

  const ulasSheet = ss.getSheetByName("Ulasan");
  const ulasData = ulasSheet ? ulasSheet.getDataRange().getValues() : [];
  const ulasan = [];
  for (let i = 1; i < ulasData.length; i++) {
    if (String(ulasData[i][4] || "").toUpperCase().trim() === "YA") {
      ulasan.push({
        nama: String(ulasData[i][1] || "Pelanggan").trim(),
        rating: Number(ulasData[i][2]) || 5,
        komentar: String(ulasData[i][3] || "").trim()
      });
    }
  }

  return jsonOutput_({ status: "sukses", pengaturan, katalog, ulasan });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");

    // Admin API is separated from customer actions and always requires a verified Google identity.
    if (String(body.action || "").indexOf("admin_") === 0) {
      const admin = verifyAdmin_(body.id_token);
      if (!admin.ok) return jsonOutput_({ status: "error", message: admin.message });
      return handleAdminAction_(body, admin.email);
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // Existing customer review flow — unchanged.
    if (body.action === "ulasan") {
      let ulasSheet = ss.getSheetByName("Ulasan");
      if (!ulasSheet) {
        ulasSheet = ss.insertSheet("Ulasan");
        ulasSheet.appendRow(["Waktu", "Nama Pembeli", "Rating", "Isi Ulasan", "Tampilkan"]);
      }
      ulasSheet.appendRow([new Date(), body.nama || "Pelanggan", Number(body.rating) || 5, body.komentar || "", "MENUNGGU"]);
      return jsonOutput_({ status: "sukses", tipe: "ulasan" });
    }

    // Existing customer order flow, now with atomic READY-stock validation.
    const pesSheet = ss.getSheetByName("Pesanan");
    if (!pesSheet) throw new Error('Tab "Pesanan" tidak ditemukan.');
    const katSheet = ss.getSheetByName("Katalog");
    const reservations = {};
    (body.items || []).forEach(item => {
      if (String(item.jenis || "").toUpperCase() !== "READY") return;
      const id = String(item.id || "").trim();
      if (!id) throw new Error("ID produk READY tidak valid.");
      reservations[id] = (reservations[id] || 0) + Math.max(1, Number(item.qty) || 1);
    });

    // Validate every requested READY item before writing the order.
    const rowsToUpdate = [];
    Object.keys(reservations).forEach(id => {
      if (!katSheet) throw new Error('Tab "Katalog" tidak ditemukan.');
      const row = findRowByValue_(katSheet, 1, id);
      if (!row) throw new Error("Produk " + id + " tidak ditemukan. Pesanan belum dicatat.");
      const raw = String(katSheet.getRange(row, 6).getValue() ?? "").toUpperCase().trim();
      if (raw === "UNLIMITED" || raw === "-" || raw === "") return;
      if (!/^\\d+$/.test(raw)) throw new Error("Format stok produk " + id + " tidak valid. Hubungi admin.");
      const available = Number(raw);
      const requested = reservations[id];
      if (available < requested) {
        throw new Error("Stok " + id + " tidak mencukupi. Tersedia " + available + ", diminta " + requested + ". Pesanan belum dicatat.");
      }
      rowsToUpdate.push({ row, next: available - requested, id });
    });

    // Script lock serializes simultaneous orders; the first valid request reserves stock.
    pesSheet.appendRow([
      new Date(), body.nama || "", "'" + String(body.wa || ""),
      body.alamat || "", body.rincian || "", Number(body.total) || 0,
      body.jenisLokasi || ""
    ]);
    rowsToUpdate.forEach(x => katSheet.getRange(x.row, 6).setValue(x.next));
    return jsonOutput_({ status: "sukses", message: "Pesanan dicatat dan stok READY berhasil diamankan." });
  } catch (err) {
    return jsonOutput_({ status: "error", message: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function verifyAdmin_(idToken) {
  if (!idToken) return { ok: false, message: "Login Google diperlukan." };
  if (IBISYU_ADMIN_CONFIG.GOOGLE_OAUTH_CLIENT_ID.indexOf("PASTE_") === 0) {
    return { ok: false, message: "Client ID Google belum dikonfigurasi oleh pemilik." };
  }
  try {
    const response = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken), {
      muteHttpExceptions: true
    });
    if (response.getResponseCode() !== 200) return { ok: false, message: "Sesi Google tidak valid atau sudah kedaluwarsa." };
    const claims = JSON.parse(response.getContentText());
    const email = String(claims.email || "").toLowerCase();
    const audienceOk = String(claims.aud || "") === IBISYU_ADMIN_CONFIG.GOOGLE_OAUTH_CLIENT_ID;
    const verified = String(claims.email_verified || "") === "true";
    const allowed = IBISYU_ADMIN_CONFIG.ADMIN_EMAILS.map(x => x.toLowerCase()).indexOf(email) >= 0;
    if (!audienceOk || !verified || !allowed) return { ok: false, message: "Akun Google ini tidak memiliki akses admin." };
    return { ok: true, email };
  } catch (err) {
    return { ok: false, message: "Verifikasi Google gagal: " + String(err) };
  }
}

function handleAdminAction_(body, adminEmail) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const action = body.action;

  if (action === "admin_bootstrap") {
    const settings = readKeyValueSheet_(ss.getSheetByName("Pengaturan"));
    const catalog = readCatalog_(ss.getSheetByName("Katalog"));
    const reviews = readReviews_(ss.getSheetByName("Ulasan"));
    const orders = readOrders_(ss.getSheetByName("Pesanan"));
    return jsonOutput_({ status: "sukses", admin: adminEmail, pengaturan: settings, katalog: catalog, ulasan: reviews, pesanan: orders });
  }

  if (action === "admin_save_product") {
    const p = body.product || {};
    if (!String(p.nama || "").trim()) throw new Error("Nama produk wajib diisi.");
    const sheet = ss.getSheetByName("Katalog");
    if (!sheet) throw new Error('Tab "Katalog" tidak ditemukan.');
    const id = String(p.id || "").trim() || ("IBY-" + Utilities.getUuid().slice(0, 8).toUpperCase());
    const values = [id, String(p.tipe || "READY").toUpperCase(), p.kategori || "Umum", p.nama, Number(p.harga) || 0, String(p.stok ?? "0"), p.foto || "", p.keterangan || ""];
    const row = findRowByValue_(sheet, 1, id);
    if (row) sheet.getRange(row, 1, 1, 8).setValues([values]);
    else sheet.appendRow(values);
    auditAdmin_(ss, adminEmail, "SIMPAN PRODUK", id);
    return jsonOutput_({ status: "sukses", id });
  }

  if (action === "admin_delete_product") {
    const sheet = ss.getSheetByName("Katalog");
    const row = findRowByValue_(sheet, 1, String(body.id || ""));
    if (!row) throw new Error("Produk tidak ditemukan.");
    sheet.deleteRow(row);
    auditAdmin_(ss, adminEmail, "HAPUS PRODUK", String(body.id));
    return jsonOutput_({ status: "sukses" });
  }

  if (action === "admin_save_setting") {
    const key = String(body.key || "").trim();
    if (!key) throw new Error("Nama pengaturan wajib diisi.");
    const sheet = ss.getSheetByName("Pengaturan");
    if (!sheet) throw new Error('Tab "Pengaturan" tidak ditemukan.');
    const row = findRowByValue_(sheet, 1, key);
    if (row) sheet.getRange(row, 2).setValue(body.value ?? "");
    else sheet.appendRow([key, body.value ?? ""]);
    auditAdmin_(ss, adminEmail, "UBAH PENGATURAN", key);
    return jsonOutput_({ status: "sukses" });
  }

  if (action === "admin_set_review_visibility") {
    const sheet = ss.getSheetByName("Ulasan");
    const row = Number(body.row);
    if (!sheet || row < 2 || row > sheet.getLastRow()) throw new Error("Baris ulasan tidak valid.");
    const visible = body.visible === true ? "YA" : "TIDAK";
    sheet.getRange(row, 5).setValue(visible);
    auditAdmin_(ss, adminEmail, "MODERASI ULASAN", "Baris " + row + " → " + visible);
    return jsonOutput_({ status: "sukses" });
  }

  throw new Error("Aksi admin tidak dikenal.");
}

function readKeyValueSheet_(sheet) {
  const out = {};
  if (!sheet || sheet.getLastRow() < 2) return out;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach(r => {
    const k = String(r[0] || "").trim();
    if (k) out[k] = r[1] instanceof Date ? r[1].toISOString() : String(r[1] ?? "");
  });
  return out;
}
function readCatalog_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues().filter(r => String(r[0] || "").trim()).map((r, i) => ({
    row: i + 2, id: String(r[0]), tipe: String(r[1] || "READY"), kategori: String(r[2] || "Umum"),
    nama: String(r[3] || ""), harga: Number(r[4]) || 0, stok: String(r[5] ?? "0"),
    foto: String(r[6] || ""), keterangan: String(r[7] || "")
  }));
}
function readReviews_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues().map((r, i) => ({
    row: i + 2, waktu: r[0] instanceof Date ? r[0].toISOString() : String(r[0] || ""),
    nama: String(r[1] || "Pelanggan"), rating: Number(r[2]) || 5, komentar: String(r[3] || ""),
    tampilkan: String(r[4] || "MENUNGGU")
  }));
}
function readOrders_(sheet) {
  if (!sheet || sheet.getLastRow() < 1) return [];
  return sheet.getDataRange().getValues().slice(1).map((r, i) => ({
    row: i + 2, waktu: r[0] instanceof Date ? r[0].toISOString() : String(r[0] || ""),
    nama: String(r[1] || ""), wa: String(r[2] || "").replace(/^'/, ""),
    alamat: String(r[3] || ""), rincian: String(r[4] || ""),
    total: Number(r[5]) || 0, jenisLokasi: String(r[6] || "")
  })).filter(o => o.nama || o.wa || o.rincian);
}
function findRowByValue_(sheet, col, value) {
  if (!sheet || sheet.getLastRow() < 2) return 0;
  const found = sheet.getRange(2, col, sheet.getLastRow() - 1, 1)
    .createTextFinder(String(value)).matchEntireCell(true).findNext();
  return found ? found.getRow() : 0;
}
function auditAdmin_(ss, email, action, detail) {
  let sheet = ss.getSheetByName("Log Admin");
  if (!sheet) {
    sheet = ss.insertSheet("Log Admin");
    sheet.appendRow(["Waktu", "Admin", "Aksi", "Detail"]);
  }
  sheet.appendRow([new Date(), email, action, detail]);
}
function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
