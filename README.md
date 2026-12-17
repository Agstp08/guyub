# Guyub — warung sayur dan olahan hasil pertanian dan peternakan Nyukupi Farms
Klik Indomaret versi desa: Pembeli, Outlet mitra 12 dusun Gunungan, Pusat Nyukupi Farms.
Panen sore, kirim malam, pagi ready di outlet. Pembeli hanya melihat stok outlet; stok pusat tersembunyi.
## Jalan lokal
npm test
npx wrangler dev
## Deploy gratis Cloudflare (sekali setup)
1. npx wrangler login   (login akun Cloudflare tpagus81@gmail.com)
2. npx wrangler d1 create guyub   -> salin database_id ke wrangler.toml
3. npm run db:migrate
4. npm run deploy   (uji otomatis jalan dulu; gagal = tidak deploy)
5. Setup Pusat sekali: buka /setup, isi sandi Pusat + ulangan (minimal 8). Tanpa token; setelah berhasil terkunci, percobaan berikutnya 409.
6. Login Pusat -> 12 Outlet -> atur nama/penanggung jawab/HP/PIN tiap outlet (PIN di-hash, tidak tampil)
7. Nomor WA Guyub awal 081382381098 tersimpan di settings database dan bisa diganti kapan saja dari Pusat tab 12 Outlet tanpa deploy ulang (tautan wa.me pembeli langsung memakai nomor baru). Sambungkan + sambungkan webhook WA Business resmi ke POST /api/wa/webhook dengan header x-wa-secret = secret WA_WEBHOOK_SECRET
## Pasang PWA satu klik
Buka URL Guyub di Chrome Android / pindai QR outlet -> tombol "Pasang aplikasi Guyub" -> ikon di layar HP. Update otomatis.
## Backup
npm run db:export   atau menu Pusat export JSON (/api/pusat/export)
