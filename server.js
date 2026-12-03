const express = require("express");
const OpenAI = require("openai");
const path = require("path");

const app = express();
app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, app: "BangThio AI", aiConfigured: Boolean(process.env.OPENAI_API_KEY) });
});

app.post("/api/generate", async (req, res) => {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return res.status(503).json({ error: "AI belum aktif. OPENAI_API_KEY belum dipasang di server." });
    }
    const { product, platform = "TikTok", duration = 18, scenes = 2, style = "Natural", background = "Sesuai produk", dna = "" } = req.body || {};
    if (!product || !String(product).trim()) return res.status(400).json({ error: "Nama atau deskripsi produk wajib diisi." });

    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const response = await client.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "Kamu adalah creative strategist affiliate Indonesia. Buat output praktis, jujur, tidak mengarang klaim produk, dalam Bahasa Indonesia. Jangan menjanjikan hasil penjualan." },
        { role: "user", content:
`Buat paket konten affiliate ${platform}.
Produk: ${product}
Product DNA / detail yang diketahui: ${dna || "Belum diberikan"}
Durasi total: ${duration} detik
Jumlah scene: ${scenes}
Gaya: ${style}
Latar: ${background}

Susun:
1. Ide cerita singkat
2. Hook pembuka
3. Naskah voiceover/dialog per scene dengan durasi yang masuk akal
4. Prompt Google Flow per scene dalam bahasa Inggris untuk visual, tetapi dialog tetap Bahasa Indonesia
5. Kunci konsistensi produk, karakter, latar, kamera, dan audio; dialog hanya diucapkan sekali, tidak berulang
6. Caption, hashtag relevan, dan CTA sesuai platform
Jangan membuat spesifikasi/keunggulan yang tidak ada datanya. Tandai bagian yang perlu dikonfirmasi.` }
      ],
      temperature: 0.7
    });
    res.json({ result: response.choices[0]?.message?.content || "Tidak ada hasil." });
  } catch (err) {
    console.error("Generate error:", err.message);
    res.status(500).json({ error: "Gagal membuat konten. Periksa konfigurasi API dan coba lagi." });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, "0.0.0.0", () => console.log(`BangThio AI running on ${port}`));
