# BangThio AI

Starter web app responsif untuk generator konten affiliate TikTok dan Shopee.

## Deploy di Render
- New Web Service -> hubungkan repository GitHub ini.
- Runtime: Node.
- Build Command: `npm install`
- Start Command: `npm start`
- Tambahkan Environment Variable `OPENAI_API_KEY` di Render (jangan commit file `.env`).
- Deploy.

## Catatan
- Foto produk pada versi starter ini hanya ditampilkan sebagai pratinjau; belum dianalisis AI Vision.
- API key hanya dibaca dari environment server.
- Hasil prompt dibuat dengan OpenAI API; biaya API terpisah dari langganan ChatGPT.
