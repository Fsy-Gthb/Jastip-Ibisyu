# Backend Order Safety — Draft

Branch ini berisi **draf** pengganti Apps Script untuk Jastip Ibisyu. Tidak ada perubahan pada branch `main`, website live, atau deployment Apps Script.

## Struktur yang diasumsikan

- `Pengaturan`: kolom A = nama pengaturan, kolom B = nilai.
- `Katalog`: A = id, B = tipe, C = kategori, D = nama, E = harga, F = stok, G = foto, H = keterangan.
- `Pesanan`: A:G mengikuti struktur lama (Waktu, Nama Pembeli, WhatsApp, Alamat, Rincian, Total, Jenis Lokasi). I:K ditambahkan untuk No Pesanan, Status, No Resi.
- `Ulasan`: Waktu, Nama Pembeli, Rating, Isi Ulasan, Tampilkan.

Pastikan header dan urutan kolom di spreadsheet benar sebelum memasang skrip. Buat salinan spreadsheet untuk pengujian.

## Yang diperbaiki dalam draf

- Idempotensi berdasarkan nomor pesanan `ORD-`.
- Validasi semua item READY dan agregasi jumlah per ID sebelum stok dikurangi.
- Menolak stok tidak cukup; tidak mengubah stok untuk OPEN PO/LIVE atau item manual `TITIP`.
- Mengembalikan status dan nomor pesanan untuk permintaan POST.
- Menambahkan endpoint `GET?action=cek_pesanan&q=...`.
- Validasi data ulasan.

## Hal yang belum dinyatakan selesai

1. Frontend saat ini mengirim POST dengan `mode: "no-cors"`. Browser tidak dapat membaca isi respons dari permintaan opaque tersebut, sehingga tampilan sukses belum dapat didasarkan pada konfirmasi server. Integrasi frontend harus diperbaiki dan diuji terhadap URL deployment Apps Script yang sesungguhnya.
2. Struktur spreadsheet aktual belum diperiksa langsung. Draf hanya mengikuti struktur kolom yang dijelaskan pemilik.
3. Harga, fee, diskon, voucher, dan total masih dikirim dari browser. Server belum menjadi sumber hitung harga final.
4. Belum dilakukan uji end-to-end, uji konkurensi, atau uji pemulihan pada salinan spreadsheet.
5. Belum ada deployment Apps Script.

## Checklist sebelum produksi

- [ ] Cadangkan spreadsheet aktif.
- [ ] Cocokkan nama tab dan header kolom dengan asumsi di atas.
- [ ] Uji di salinan spreadsheet, bukan spreadsheet live.
- [ ] Uji dua POST dengan nomor pesanan sama; hanya satu baris boleh tersimpan.
- [ ] Uji stok cukup, stok tidak cukup, stok kosong, UNLIMITED, dan dua item dengan ID sama.
- [ ] Pastikan kegagalan update stok tidak meninggalkan pesanan yang seolah berhasil.
- [ ] Uji pencarian dengan nomor pesanan dan nomor WhatsApp.
- [ ] Uji ulasan valid dan tidak valid.
- [ ] Perbaiki frontend agar hanya menampilkan konfirmasi tersimpan setelah ada mekanisme konfirmasi server yang benar-benar teruji.
- [ ] Uji browser desktop dan mobile, lalu baru rencanakan deployment dengan persetujuan pemilik.

**Jangan tempelkan skrip ini ke deployment aktif sebelum checklist dan integrasi frontend selesai.**
