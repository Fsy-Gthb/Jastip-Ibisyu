# Panduan pemasangan Jastip Ibisyu — release candidate

Dokumen ini mengikuti struktur workbook Jastip Ibisyu yang sudah diperiksa. Gunakan salinan spreadsheet untuk uji coba pertama. Jangan jalankan checkout pelanggan sampai seluruh uji penerimaan di bagian akhir lulus.

## File utama

- Website pelanggan: `index.html` (desain storefront dipertahankan).
- Backend Google Apps Script: `apps-script/Code.gs`.
- Dashboard admin: `admin/index.html` (saat ini masih preview visual; belum CRUD/terhubung ke Spreadsheet).
- Endpoint Apps Script yang saat ini tertulis di website adalah deployment lama. Setelah memasang script baru, ganti `CONFIG.SHEET_API_URL` dengan URL deployment baru.

## Struktur Spreadsheet yang harus dipertahankan

Nama tab dan kolom:
- `Pengaturan`: A = key, B = value, C = catatan. Ubah nilai di kolom B saja; jangan mengganti key di kolom A.
- `Katalog`: A:H = ID, TIPE, KATEGORI, NAMA, HARGA, STOK, FOTO, KETERANGAN.
- `Pesanan`: A:K = WAKTU, NAMA, NO WA, ALAMAT, RINCIAN BARANG, TOTAL TAGIHAN, JENIS / LOKASI, STATUS BAYAR, NO PESANAN, STATUS PESANAN, NO RESI.
- `Ulasan`: A:E = WAKTU, NAMA CUSTOMER, RATING, ISI ULASAN, TAMPILKAN.
- `Dashboard`: ringkasan formula yang sudah ada.

Penting:
- Kolom H di Pesanan adalah Status Bayar. Jangan menaruh nomor invoice di kolom ini.
- Data historis dengan nomor `INV-...` harus tetap dipertahankan. Backend baru memakai `ORD-...` untuk pesanan baru.
- Tipe katalog yang didukung: `Ready`, `LIVE`, dan `PO`. Baris LIVE/PO boleh memiliki kategori kosong.
- Stok Ready dapat berupa angka, `UNLIMITED`, atau `-`. Pastikan stok Ready diisi benar sebelum membuka pemesanan.

## Cara memasang backend di Google Apps Script

1. Buka spreadsheet yang benar dan pastikan akun yang digunakan adalah pemilik/administrator.
2. Buat salinan spreadsheet untuk pengujian. Lakukan langkah berikut di salinan itu dahulu.
3. Dari spreadsheet, buka **Extensions → Apps Script**. Ini harus project yang terikat ke spreadsheet tersebut agar `SpreadsheetApp.getActiveSpreadsheet()` menunjuk ke file yang benar.
4. Buka file `Code.gs` yang ada. Hapus isi file tersebut dan tempel seluruh isi dari file repository `apps-script/Code.gs`. Pastikan tidak ada file .gs lain yang mendefinisikan `doGet` atau `doPost` kedua kali.
5. Simpan project.
6. Jalankan fungsi pemeriksaan sederhana dari editor hanya jika fungsi tersebut memang tersedia; untuk pertama kali Google akan meminta otorisasi. Tinjau izin dan berikan hanya dari akun pemilik yang berwenang.
7. Pilih **Deploy → New deployment → Web app**.
8. Jalankan sebagai akun pemilik/deployer. Atur akses sesuai kebutuhan integrasi publik dan kebijakan akun Google. Jangan pernah membagikan akses editor spreadsheet kepada pelanggan.
9. Selesaikan otorisasi, deploy, lalu salin URL Web app yang berakhiran `/exec`.
10. Ganti nilai `CONFIG.SHEET_API_URL` di website dengan URL deployment tersebut. Jangan mengubah URL menjadi URL editor Apps Script.
11. Uji endpoint GET terlebih dahulu dengan membuka URL `/exec` di browser. Respons yang diharapkan berupa JSON dengan `status`, `pengaturan`, `katalog`, dan `ulasan`.

## Pengaturan operasional di tab Pengaturan

- Ubah hanya kolom B pada baris key yang tersedia.
- `judul_event`, `close_po`, `sedang_live`, `jam_tutup_live`, `info_live`: informasi event dan status sesi.
- `po_1` sampai `po_4`: informasi jadwal Open PO sesuai format yang sudah dipakai website.
- `live_1`, `live_2`: nama/lokasi sesi live sesuai format yang sudah dipakai website.
- `bundling_min_qty`, `bundling_potongan`: ambang jumlah barang dan nominal potongan.
- `voucher_1`: format nilai yang dibaca website adalah `KODE|NOMINAL|MINIMAL_BELANJA|WA1,WA2`; bagian nomor WA boleh kosong.
- `vip_buyers`: daftar nomor dan label VIP sesuai format `NOMOR:LABEL,NOMOR:LABEL`.
- `admin_wa`, `admin_wa_live_1`, `admin_wa_live_2`: nomor WhatsApp admin dalam format internasional tanpa tanda plus/spasi.
- Jangan menghapus baris key dan jangan mengganti nama key.

## Perilaku backend yang sudah disiapkan

- Menulis pesanan baru ke kolom A:K tanpa mengubah kolom H.
- Nomor pesanan baru harus berformat `ORD-...`; nomor historis `INV-...` tidak dikonversi.
- Pengiriman ulang nomor pesanan yang sama dideteksi sebagai duplikat untuk mencegah pengurangan stok dua kali.
- Validasi ID, jenis, harga katalog, dan stok Ready dilakukan di server.
- Ulasan masuk dengan status moderasi `MENUNGGU`; hanya ulasan berstatus `YA` yang dibaca publik.
- Pencarian status hanya menerima nomor pesanan persis, bukan nomor WhatsApp.
- Total checkout masih merupakan estimasi yang harus diverifikasi admin. Ongkir belum dihitung otomatis. Harga barang TITIP manual juga perlu diverifikasi admin.

## Batasan yang belum boleh dianggap selesai

- Website saat ini mengirim POST dengan `fetch(..., mode: "cors")` dan mengharapkan respons JSON yang dapat dibaca browser. Perilaku CORS/redirect deployment Apps Script harus diuji dari domain website yang sebenarnya. Jika browser memblokir respons, checkout akan gagal tertutup (keranjang tidak dikosongkan); jangan mengubahnya menjadi sukses palsu.
- Dashboard admin `admin/index.html` masih berupa preview data contoh. CRUD katalog, pengaturan, status pesanan, resi, laporan, moderasi ulasan, autentikasi server-side dan audit log belum selesai.
- Daftar email admin yang pernah disepakati belum boleh dianggap sebagai kontrol akses aktif. Jangan menaruh rahasia/token admin di HTML publik.
- Backend belum menjadi mesin penagihan final: ongkir, biaya layanan, voucher, bundling dan total final harus diverifikasi admin. Jangan meminta pelanggan mentransfer berdasarkan estimasi checkout.
- Belum ada pengujian transaksi nyata, konkurensi stok, pemulihan jika operasi tulis sebagian gagal, maupun pengujian keamanan admin.

## Uji penerimaan wajib sebelum membuka ke pelanggan

1. GET katalog/settings menampilkan data workbook yang benar.
2. Pesanan uji masuk ke baris baru dan H tetap tidak berubah.
3. Nomor pesanan duplikat tidak membuat baris kedua dan tidak mengurangi stok lagi.
4. Stok Ready cukup berkurang sesuai jumlah; stok tidak cukup ditolak.
5. LIVE/PO tidak mengurangi stok Ready.
6. Kegagalan jaringan/server tidak menampilkan halaman sukses dan tidak mengosongkan keranjang.
7. Ulasan tersimpan sebagai MENUNGGU dan tidak tampil ke publik sampai disetujui.
8. Nomor pesanan historis INV tetap utuh.
9. Pencarian pesanan tidak membuka data dengan nomor WhatsApp saja.
10. CORS diuji dari browser di website sebenarnya, bukan hanya lewat tombol Run di editor Apps Script.

**Status saat dokumen dibuat:** source ada di branch `release-candidate-checkout-safety`; belum di-merge ke `main`, belum dipasang ke Apps Script, belum diotorisasi, dan belum diuji end-to-end. Ini adalah kandidat integrasi, bukan pengumuman bahwa toko sudah siap menerima pesanan.
