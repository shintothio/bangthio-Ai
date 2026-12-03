
const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const path = require("path");

const app = express();

app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    app: "BangThio AI",
    aiConfigured: Boolean(process.env.GEMINI_API_KEY)
  });
});

app.post("/api/generate", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: "Gemini belum aktif. GEMINI_API_KEY belum dipasang."
      });
    }

    
const {
  product,
  platform = "TikTok",
  duration = 18,
  scenes = 2,
  style = "Natural",
  background = "Sesuai produk",
  dna = "",
  character = "",
  characterName = "",
  characterClothing = ""
} = req.body || {};


    if (!product || !String(product).trim()) {
      return res.status(400).json({
        error: "Nama atau deskripsi produk wajib diisi."
      });
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    });

    const prompt = `
Buat paket konten affiliate ${platform}.

Produk: ${product}
Product DNA / detail yang diketahui: ${dna || "Belum diberikan"}
Durasi total: ${duration} detik
Jumlah scene: ${scenes}
Gaya: ${style}
Latar: ${background} 
Karakter AI:
Nama karakter: ${characterName || "Belum ditentukan"}
Deskripsi karakter: ${character || "Tidak ada"}
Pakaian karakter: ${characterClothing || "Sesuai konsep"}

ATURAN KONSISTENSI KARAKTER:
1. Pertahankan wajah dan identitas karakter yang sama.
2. Pertahankan warna kulit, rambut, dan ciri fisik.
3. Pertahankan pakaian dan aksesori di setiap scene.
4. Jangan mengganti karakter di tengah video.
5. Semua scene harus menggunakan karakter yang sama.



Susun:
1. Ide cerita singkat
2. Hook pembuka
3. Naskah voiceover/dialog per scene dengan durasi masuk akal
4. Prompt Google Flow per scene dalam bahasa Inggris untuk visual, tetapi dialog tetap Bahasa Indonesia
5. Kunci konsistensi produk, karakter, latar, kamera, dan audio. Dialog hanya diucapkan sekali dan tidak berulang.
6. Caption, hashtag relevan, dan CTA sesuai platform.

Jangan membuat spesifikasi atau keunggulan produk yang tidak ada datanya.
Tandai bagian yang perlu dikonfirmasi.
`;

    const response = await ai.models.generateContent({
  model: "gemini-3.5-flash-lite",
  contents: prompt,
  config: {
    systemInstruction:
      "Kamu adalah creative strategist affiliate Indonesia. Buat output praktis, jujur, tidak mengarang klaim produk, dalam Bahasa Indonesia. Jangan menjanjikan hasil penjualan.",
    temperature: 0.7
  }
});

    res.json({
      result: response.text || "Tidak ada hasil."
    });

  
} catch (err) {
    const message = err?.message || String(err);

    console.error("Gemini Generate error:", message);

    res.status(500).json({
      error: message
    });
  }

});

const port = process.env.PORT || 3000;

app.listen(port, "0.0.0.0", () => {
  console.log(`BangThio AI running on ${port}`);
});
