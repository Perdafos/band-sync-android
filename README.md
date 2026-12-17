# Band Sync

## Struktur
- server/index.ts : Hono + ws (room, jam master, upload, distribusi WAV)
- src/audioConverter.ts : MP3/WAV -> WAV 16-bit + trim hening awal
- src/clockSync.ts : sinkronisasi jam ala NTP
- src/player.ts : scheduler Web Audio, routing L/R, metronom
- src/App.tsx : UI Host dan anggota
- public/ : manifest, service worker, ikon

## Menjalankan (Node 20+)
    npm install
    npm run build
    npm start
Hubungkan semua HP ke hotspot yang sama, lalu buka alamat yang tercetak di terminal.
Server bisa dijalankan di laptop yang tersambung ke hotspot, atau di HP Host lewat Termux.
`npm install` butuh internet, cukup sekali.

## HTTPS (diperlukan untuk Wake Lock dan instal PWA)
Di alamat http://192.168.x.x browser mematikan Wake Lock dan service worker.
Buat sertifikat dengan mkcert (ganti IP sesuai milikmu):

    mkcert -install
    mkcert -key-file certs/key.pem -cert-file certs/cert.pem 192.168.43.10

Pasang rootCA.pem (lokasinya: `mkcert -CAROOT`) di tiap HP sebagai sertifikat CA tepercaya,
jalankan ulang server, lalu buka versi https. Tanpa HTTPS, set layar HP agar tidak mati otomatis.

## Latihan
1. Satu orang centang "Saya Host", yang lain gabung biasa.
2. Nyalakan sync test di semua HP, dekatkan headset, atur kalibrasi sampai bunyinya menyatu.
3. Host unggah lagu, tunggu semua Ready, tekan Play.

## Batasan
- Lagu disimpan di RAM server; unggah ulang setelah server di-restart.
- Gunakan headset kabel; Bluetooth menambah latensi besar dan tidak stabil.
- Jam audio tiap HP bisa bergeser sedikit pada lagu sangat panjang; Pause lalu Play untuk menyelaraskan.
- Tidak ada password; pakai hanya di jaringan pribadi.

## APK Android (lewat GitHub Actions)
Push proyek ini ke GitHub, buka tab Actions, lalu unduh artifact `band-sync-apk`.
Server sudah ada di dalam APK (folder native/). HP Host: sambungkan/nyalakan hotspot, lalu "Buat room di HP ini". Anggota menemukan room secara otomatis.
