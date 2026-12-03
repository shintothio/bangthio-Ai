const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const path = require("path");
const app = express();

app.use(express.json({ limit: "20mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => res.json({
  ok: true,
  app: "BangThio AI",
  aiConfigured: Boolean(process.env.GEMINI_API_KEY)
}));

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
      characterClothing = "",
      productPhoto = null,
      characterPhoto = null
    } = req.body || {};

    if (!product || !String(product).trim()) {
      return res.status(400).json({
        error: "Nama atau deskripsi produk wajib diisi."
      });
    }

    const validMimeTypes = ["image/jpeg", "image/png", "image/webp"];
    function validatePhoto(photo, label) {
      if (!photo) return null;
      if (
        !validMimeTypes.includes(photo.mimeType) ||
        typeof photo.data !== "string" ||
        photo.data.length > 8500000
      ) {
        throw new Error(
          `Foto ${label} tidak valid atau terlalu besar. Gunakan JPG/PNG/WEBP maksimal sekitar 6 MB.`
        );
      }
      return {
        inlineData: {
          mimeType: photo.mimeType,
          data: photo.data
        }
      };
    }

    const productImagePart = validatePhoto(productPhoto, "produk");
    const characterImagePart = validatePhoto(characterPhoto, "karakter");

    const prompt = buildPrompt({
      product,
      platform,
      duration,
      scenes,
      style,
      background,
      dna,
      character,
      characterName,
      characterClothing,
      hasProductPhoto: Boolean(productPhoto),
      hasCharacterPhoto: Boolean(characterPhoto)
    });

    const imageParts = [];
    if (productImagePart) {
      imageParts.push({ text: "FOTO REFERENSI PRODUK. Gunakan foto ini sebagai acuan visual utama produk." });
      imageParts.push(productImagePart);
    }
    if (characterImagePart) {
      imageParts.push({ text: "FOTO REFERENSI KARAKTER. Gunakan foto ini sebagai acuan utama identitas visual karakter." });
      imageParts.push(characterImagePart);
    }

    const contents = imageParts.length
      ? [...imageParts, { text: prompt }]
      : prompt;

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents,
      config: {
        systemInstruction:
          "Kamu adalah creative strategist affiliate Indonesia. Buat output praktis, jujur, tidak mengarang klaim produk, dalam Bahasa Indonesia. Jangan menjanjikan hasil penjualan.",
        temperature: 0.7
      }
    });

    res.json({ result: response.text || "Tidak ada hasil." });
  } catch (err) {
    const message = err?.message || String(err);
    console.error("Gemini Generate error:", message);
    const status = message.startsWith("Foto ") ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

function buildPrompt({
  product,
  platform,
  duration,
  scenes,
  style,
  background,
  dna,
  character,
  characterName,
  characterClothing,
  hasProductPhoto,
  hasCharacterPhoto
}) {
  return `
Buat paket konten affiliate ${platform} berbahasa Indonesia.

PRODUK: ${product}
DETAIL PRODUK YANG DIKETAHUI: ${dna || "Belum diberikan"}
FOTO PRODUK TERLAMPIR: ${hasProductPhoto ? "YA. Foto produk adalah referensi visual utama." : "TIDAK."}

DURASI TOTAL: ${duration} detik
JUMLAH SCENE: ${scenes}
GAYA: ${style}
LATAR: ${background}

KARAKTER: ${characterName || "Belum ditentukan"}
DESKRIPSI KARAKTER: ${character || "Tidak ada"}
PAKAIAN: ${characterClothing || "Sesuai konsep"}
FOTO KARAKTER TERLAMPIR: ${hasCharacterPhoto ? "YA. Foto karakter adalah referensi identitas visual utama." : "TIDAK."}

ATURAN KUNCI REFERENSI VISUAL:
1. Jika foto karakter terlampir, pertahankan identitas wajah yang sama pada SEMUA scene: bentuk wajah, mata, hidung, bibir, rahang, warna kulit, gaya dan warna rambut, serta ciri visual yang tampak. Jangan mengganti orang, membuat wajah baru, atau mengubah usia yang terlihat.
2. Pertahankan pakaian dan aksesori karakter sesuai foto/deskripsi pada semua scene, kecuali pengguna secara eksplisit meminta perubahan.
3. Jika foto produk terlampir, pertahankan produk sesuai foto: bentuk, proporsi, warna, bahan, tekstur, logo, label, detail, dan desain kemasan. Jangan menambah, menghilangkan, atau mengubah bagian produk.
4. Karakter harus berinteraksi secara wajar dengan produk. Jangan membuat tangan menembus benda, kaca, atau permukaan.
5. Jaga kesinambungan karakter, produk, lokasi, pencahayaan, dan gaya visual antarscene.
6. Foto referensi hanya digunakan untuk konsistensi visual. Jangan menebak identitas orang atau mengarang klaim produk.

FORMAT WAJIB:
Buat ide cerita dan hook singkat.
Kemudian setiap scene harus memakai format:

SCENE 1:
GOOGLE FLOW PROMPT:
[Tulis SATU prompt lengkap siap ditempel ke Google Flow. Deskripsi visual, kamera, gerakan, ekspresi, pencahayaan, dan arahan teknis dalam bahasa Inggris. Dialog yang diucapkan harus berbahasa Indonesia dan ditulis langsung di dalam prompt dengan tanda kutip. Sertakan durasi scene, instruksi spoken dialogue dan lip-sync. Dialog tidak boleh diulang.]

Ulangi sesuai jumlah scene. Setiap scene harus mandiri dan bisa disalin sendiri, tetapi wajah karakter, pakaian, produk, dan visual tetap konsisten.
Jangan buat bagian dialog terpisah. Dialog wajib menyatu di dalam GOOGLE FLOW PROMPT.
Setelah semua scene, buat CAPTION & CTA terpisah. Caption, CTA, dan hashtag tidak boleh masuk ke prompt scene.
Tandai informasi produk yang perlu dikonfirmasi.
`;
}

const port = process.env.PORT || 3000;
app.listen(port, "0.0.0.0", () => {
  console.log(`BangThio AI running on ${port}`);
});
