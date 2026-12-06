# Production Integration — Jastip Ibisyu

Isolated integration workspace. No change to `main`, active website deployment, or live Apps Script.

## Verified source workbook (uploaded 6 Dec 2026)
Tabs and actual headers:
- `Pengaturan`: key/value/note in A:C; 18 configuration rows plus a TIPS row.
- `Katalog`: A:H = ID, TIPE, KATEGORI, NAMA, HARGA, STOK, FOTO, KETERANGAN; 7 products.
- `Pesanan`: A:K = WAKTU, NAMA, NO WA, ALAMAT, RINCIAN BARANG, TOTAL TAGIHAN, JENIS / LOKASI, STATUS BAYAR, NO PESANAN, STATUS PESANAN, NO RESI; 6 historical transactions.
- `Ulasan`: A:E = WAKTU, NAMA CUSTOMER, RATING, ISI ULASAN, TAMPILKAN; currently header only.
- `Dashboard`: summary formulas and operational links.

## Compatibility findings
- Historical invoice numbers use `INV-...`; keep them intact. New order IDs must not assume all historical IDs use `ORD-`.
- Payment status is column H; order number/status/tracking are I:K. Never overwrite H.
- Catalog has seven records. Some LIVE/PO rows have blank category cells; code must tolerate optional category.
- The uploaded source is an XLSX. The supplied Google Sheets URL identifies the intended native spreadsheet, but no Google Sheets API connector is available in this workspace to inspect or mutate it directly.
- Preserve WhatsApp numbers as text to avoid losing leading zeroes.

## Workstream state
- Storefront source is available in `storefront-reliability-performance`; preserve its customer-facing design.
- Admin page is present in this branch under `admin/index.html`, but is a static preview, not connected CRUD.
- Apps Script safety draft exists on `backend-order-safety`. It needs further alignment and end-to-end testing before production; do not treat it as deployable.
- A single unified Apps Script deployment is required. Do not combine multiple doGet/doPost definitions by copy-paste.

## Remaining work before production
1. Configure/verify native Google Sheet access using owner-authorized Apps Script access.
2. Implement admin authentication and server-side allowlist authorization. Never trust client-only email checks.
3. Implement catalog CRUD, image upload, order updates, review moderation, and audit trail.
4. Replace the storefront's opaque `no-cors` POST flow. An order must not show success or clear the cart until the server confirms persistence. This remains a release blocker: Apps Script cross-origin behavior and the current frontend submission flow have not been validated together.
5. Make order writes idempotent and validate stock atomically under a lock. Define price/fee/discount authority server-side.
6. Make tracking private: do not reveal orders from phone number alone without a second verification factor.
7. Test on a spreadsheet copy: duplicate submissions, concurrent stock, failures/rollback, old INV records, reviews, admin access, and mobile workflows.
8. Only after successful tests prepare deployment and request explicit approval.

## Work completed in this pass
- Corrected the backend draft's new-order mapping so the existing payment-status column H is not overwritten; order number, order status, and tracking number map to I:K.
- Corrected order-status lookup to read order number from I and order status from J.
- Restricted server-side tracking lookup to an exact order number; phone number alone no longer returns customer order data.
- Updated the storefront tracking prompt to request an order number only.

## Release decision
**Not approved for customer launch yet.** The current storefront uses an opaque `no-cors` POST pattern and can show a success state without reading a server confirmation. No Google Apps Script deployment, Google Sheet authorization, admin authentication test, stock concurrency test, or end-to-end checkout test has been completed. The checkout now fails closed rather than falsely reporting success if it cannot read the server response; this may prevent checkout until the Apps Script deployment's CORS response is verified. Do not publish this branch as a live ordering site until these gates are closed.

## Important
No production deployment, merge to `main`, or active spreadsheet mutation has occurred.
