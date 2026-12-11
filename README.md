# itin-korsel-japan

Peta itinerary Cherry Blossom Korea Selatan & Jepang, 24 Maret–5 April 2027. Situs ini terpisah dari `itin-korsel`.

- `workbook.js` adalah snapshot dari `Cherry Blossom Korsel - Japan 2027.xlsx`. Untuk memperbaruinya, jalankan `python3 scripts/import-xlsx.py /path/to/workbook.xlsx` (butuh `openpyxl`).
- Tombol **Sinkronisasi Google Sheets** memanggil `/api/itinerary`, lalu menyimpan hasil di browser. Perubahan biaya bisa langsung diterapkan. Jika tanggal, aktivitas, urutan, waktu, lokasi atau deskripsi rute berubah, sinkronisasi ditolak sampai snapshot dan rute ditinjau ulang. Tidak ada pencarian rute otomatis saat membuka situs atau mengganti tanggal.
- Peta Jepang membedakan rencana tertulis, lintasan jalan/rel yang dipetakan, dan jadwal yang belum terverifikasi. Segmen yang belum lengkap tidak disambung dengan garis lurus. Peta resmi operator tersedia di detail aktivitas.
- Data rel dan jalur pejalan kaki berasal dari [OpenStreetMap contributors (ODbL)](https://www.openstreetmap.org/copyright). `scripts/build-rail.py` membangun aset rel dari tanggapan API `https://api.openstreetmap.org/api/0.6/relation/{id}/full.json` yang disimpan sebagai `japan-{id}.json` di folder argumen.
- `connections.js` mengurutkan lintasan dari pin ke pin dan menyertakan akses pejalan kaki atau opsi jalan raya. Untuk membangunnya kembali: `python3 scripts/export-connections.py /path/pins.json` (Playwright + Chrome), lalu `python3 scripts/build-connections.py /path/pins.json /path/route-cache` (requests). Garis putus-putus menandai alternatif atau skema penerbangan; skema bukan jejak pesawat. Untuk memeriksa peta dan semua sambungan gunakan `python3 scripts/check-connections.py https://itin-korsel-japan.vercel.app/`.
- Google Maps memakai browser key yang sama dengan `itin-korsel` di kode sumber, bukan Vercel env var. Batasi key ke API Maps dan domain produksi yang diizinkan di Google Cloud.

Jalankan `vercel dev` untuk menguji halaman dan endpoint lokal. Deployment ditautkan ke proyek Vercel `itin-korsel-japan`, bukan proyek Korea saja.
