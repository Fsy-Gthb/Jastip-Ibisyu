# Production Integration — Jastip Ibisyu

This branch is an isolated integration workspace based on storefront-reliability-performance. It does not change main or any live deployment.

## Current state
- Customer storefront: original customer-facing layout retained from reliability branch.
- Admin dashboard: copied into `admin/index.html`; this is still a visual preview and is not yet wired to live data.
- Database workbook: final XLSX layout exists separately. It must be converted to a native Google Sheet before Apps Script can reliably use it as the production database.
- Apps Script: requires a single unified deployment. Do not paste separate files with duplicate doGet/doPost handlers.

## Required before live integration
1. Convert the final XLSX workbook to native Google Sheets (File > Save as Google Sheets) and provide the resulting spreadsheet URL.
2. Confirm the spreadsheet's tabs and columns after conversion: Pengaturan A:C; Katalog A:H; Pesanan A:K; Ulasan A:E.
3. Configure a Google OAuth Web Client ID for the admin sign-in page. Keep the existing approved admin email allowlist server-side.
4. Test Apps Script GET and POST behavior against the converted sheet, including cross-origin behavior from the actual website origin.
5. Verify duplicate-order handling, READY-stock concurrency, tracking privacy, review moderation, admin CRUD, and rollback behavior on a test copy.
6. Only after successful tests should a production deployment be prepared for owner approval.

## Important
The admin page is not production-ready yet. A visual dashboard is not the same as a connected admin system. No deployment, merge to main, or changes to the active spreadsheet are performed by this branch.
