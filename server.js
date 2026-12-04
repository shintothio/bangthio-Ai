const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const path = require("path");
const installCommercial = require("./commercial");
const app = express();

app.use(express.json({ limit: "20mb" }));

// Sistem akun, lifetime access, dan batas penggunaan
installCommercial(app);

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
      characterPhoto = null,
      customStory = ""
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
      hasCharacterPhoto: Boolean(characterPhoto),
      customStory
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


app.post("/api/scene-preview", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: "GEMINI_API_KEY belum dipasang." });
    const { scenePrompt = "", productPhoto = null, characterPhoto = null } = req.body || {};
    if (!String(scenePrompt).trim()) return res.status(400).json({ error: "Prompt scene wajib diisi." });
    const valid = ["image/jpeg", "image/png", "image/webp"];
    const parts = [];
    for (const [photo, label] of [[productPhoto, "PRODUCT"], [characterPhoto, "CHARACTER"]]) {
      if (!photo) continue;
      if (!valid.includes(photo.mimeType) || typeof photo.data !== "string" || photo.data.length > 8500000) throw new Error("Foto referensi tidak valid atau terlalu besar.");
      parts.push({ text: "REFERENCE IMAGE " + label + ". Preserve identity and visible details faithfully." });
      parts.push({ inlineData: { mimeType: photo.mimeType, data: photo.data } });
    }
    parts.push({ text: "Generate one photorealistic storyboard still for this exact scene. Follow its described pose, action, expression, camera framing and product interaction; do not use a generic repeated pose. Preserve the same person's face from the character reference and the exact visible product design from the product reference. Hands must contact objects naturally. No text, watermark, collage or panels. Scene prompt:\n" + scenePrompt });
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const response = await ai.models.generateContent({ model: "gemini-2.5-flash-image", contents: parts, config: { responseModalities: ["IMAGE"] } });
    const img = (response.candidates?.[0]?.content?.parts || []).find(x => x.inlineData?.data);
    if (!img) throw new Error("Gemini tidak mengembalikan gambar. Pastikan API key memiliki akses ke model image generation.");
    res.json({ image: "data:" + (img.inlineData.mimeType || "image/png") + ";base64," + img.inlineData.data });
  } catch (err) { console.error("Scene preview error:", err?.message || err); res.status(500).json({ error: err?.message || "Preview gagal." }); }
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
  hasCharacterPhoto,
  customStory
}) {
  const characterRules = hasCharacterPhoto
    ? `
FOTO KARAKTER TERLAMPIR: YA.
PRIORITAS MUTLAK: Foto karakter adalah satu-satunya sumber identitas visual.

DILARANG:
- Mengarang atau menebak usia numerik.
- Mengubah bentuk wajah, mata, hidung, bibir, dan rahang.
- Mengubah warna kulit, rambut, atau gaya rambut.
- Membuat wajah baru yang hanya mirip secara umum.
- Mengganti pemeran atau melakukan face-swap.
- Mempercantik secara berlebihan atau mengubah usia tampak.
- Menggunakan deskripsi teks yang bertentangan dengan foto.

WAJAH DAN IDENTITAS:
Pertahankan identitas perempuan atau laki-laki pada foto referensi. Ikuti bentuk wajah, proporsi wajah, mata, alis, hidung, bibir, senyum, warna kulit, garis rambut, gaya rambut, warna rambut, dan usia tampak berdasarkan foto.

PAKAIAN:
Ikuti pakaian, aksesori, dan penampilan yang terlihat pada foto karakter. Jangan mengganti pakaian kecuali pengguna meminta perubahan.

SETIAP SCENE:
Gunakan orang yang sama berdasarkan foto karakter asli. Jangan menciptakan identitas baru. Pertahankan wajah dan penampilan yang sama pada seluruh frame dan scene.

Jika deskripsi karakter, nama, usia, atau pakaian dari teks bertentangan dengan foto, utamakan foto karakter.
`
    : `
FOTO KARAKTER TERLAMPIR: TIDAK.
Gunakan deskripsi karakter yang diberikan pengguna.
Jangan mengarang detail identitas yang tidak diberikan.
`;

  const productRules = hasProductPhoto
    ? `
FOTO PRODUK TERLAMPIR: YA.
Gunakan foto produk sebagai sumber desain utama.

Pertahankan bentuk, siluet, proporsi, warna, bahan, tekstur, jahitan, logo, tulisan, label, aksesori, jumlah komponen, dan seluruh detail yang terlihat.

Dilarang mendesain ulang, mengganti model, mengubah warna, atau menambahkan detail produk yang tidak terlihat.

Setiap scene harus menampilkan produk yang sama dengan foto referensi.
`
    : `
FOTO PRODUK TERLAMPIR: TIDAK.
Gunakan informasi produk yang diberikan pengguna.
Jangan mengarang fitur atau klaim produk.
`;

  return `
Buat paket konten affiliate ${platform} berbahasa Indonesia.

PRODUK: ${product}
DETAIL PRODUK: ${dna || "Belum diberikan"}

DURASI TOTAL: ${duration} detik
JUMLAH SCENE: ${scenes}
GAYA: ${style}
LATAR: ${background}

IDE CERITA CUSTOM:
${customStory || "Tidak ada; buat ide kreatif berdasarkan produk."}

Jika ide cerita custom diisi, ikuti maksud dan inti cerita pengguna.

KARAKTER:
${hasCharacterPhoto ? "Identitas mengikuti foto karakter." : (characterName || "Belum ditentukan")}

DESKRIPSI KARAKTER:
${hasCharacterPhoto ? "Jangan menambahkan ciri fisik berdasarkan tebakan. Ikuti foto." : (character || "Tidak ada")}

PAKAIAN:
${hasCharacterPhoto ? "Ikuti pakaian pada foto karakter." : (characterClothing || "Sesuai konsep")}

ATURAN KETAT FOTO REFERENSI:

${productRules}

${characterRules}

ATURAN KONTINUITAS:
1. Identitas karakter harus konsisten dari scene pertama sampai terakhir.
2. Produk harus mempertahankan desain yang sama pada setiap scene.
3. Pakaian, aksesori, dan penampilan karakter tidak boleh berubah tanpa permintaan pengguna.
4. Karakter boleh mengubah pose, ekspresi, dan arah pandangan secara natural tanpa mengubah identitas.
5. Tangan harus menggenggam produk secara anatomis wajar. Jari tidak boleh menembus produk, kaca, pintu showcase, atau permukaan lainnya.
6. Perhatikan kontak fisik, bayangan, dan posisi objek agar realistis.
7. Hindari sudut kamera ekstrem yang menyebabkan perubahan wajah atau distorsi produk.
8. Setiap scene wajib mengulang instruksi identitas karakter dan kesetiaan desain produk agar dapat digunakan secara mandiri.
9. Jangan menjanjikan hasil identik 100%. Prioritaskan kemiripan visual setinggi mungkin.

INSTRUKSI WAJIB DALAM SETIAP PROMPT GOOGLE FLOW:
"Use the attached original character reference image as the primary identity source. Preserve the exact same person's facial identity, facial proportions, natural appearance, hairstyle, hair color, and apparent age. Do not invent or alter facial features. Use the attached product reference image as the exact product design. Do not redesign, replace, or alter any visible product detail. Maintain consistent character and product appearance throughout all frames."

FORMAT WAJIB:

Buat ide cerita dan hook singkat.

Kemudian setiap scene harus menggunakan format:

SCENE 1:
GOOGLE FLOW PROMPT:
[Tulis satu prompt lengkap siap ditempel ke Google Flow. Deskripsi visual, kamera, gerakan, ekspresi, pencahayaan, dan arahan teknis dalam bahasa Inggris. Dialog harus berbahasa Indonesia dan ditulis langsung di dalam prompt menggunakan tanda kutip. Sertakan durasi scene dan instruksi lip-sync.]

Ulangi sesuai jumlah scene.

SETIAP SCENE HARUS:
- Mandiri dan bisa disalin sendiri.
- Memiliki dialog berbeda dan tidak berulang.
- Menggunakan karakter yang sama.
- Menggunakan produk yang sama.
- Mempertahankan kesinambungan visual.

Jangan membuat bagian dialog terpisah.

Setelah seluruh scene, buat CAPTION & CTA secara terpisah.

Caption, CTA, dan hashtag tidak boleh masuk ke prompt scene.

Tandai informasi produk yang perlu dikonfirmasi.
`;
}

 {
  return `
Buat paket konten affiliate ${platform} berbahasa Indonesia.

PRODUK: ${product}
DETAIL PRODUK YANG DIKETAHUI: ${dna || "Belum diberikan"}
FOTO PRODUK TERLAMPIR: ${hasProductPhoto ? "YA. Foto produk adalah referensi visual utama." : "TIDAK."}

DURASI TOTAL: ${duration} detik
JUMLAH SCENE: ${scenes}
GAYA: ${style}
LATAR: ${background}
IDE CERITA CUSTOM: ${customStory || "Tidak ada; buat ide kreatif berdasarkan produk."}
Jika ide custom diisi, ikuti inti cerita pengguna dan kembangkan menjadi scene tanpa mengubah maksudnya.

KARAKTER: ${characterName || "Belum ditentukan"}
DESKRIPSI KARAKTER: ${character || "Tidak ada"}
PAKAIAN: ${characterClothing || "Sesuai konsep"}
FOTO KARAKTER TERLAMPIR: ${hasCharacterPhoto ? "YA. Foto karakter adalah referensi identitas visual utama." : "TIDAK."}

ATURAN KETAT KESETIAAN FOTO REFERENSI — PRIORITAS TERTINGGI:
1. FOTO PRODUK: jadikan foto produk terlampir sebagai sumber kebenaran visual utama. Reproduksi produk sedekat mungkin dengan foto asli; jangan mendesain ulang, mengubah model, bentuk, siluet, proporsi, warna, corak, bahan, tekstur, jahitan, aksesori, jumlah komponen, logo, tulisan, label, atau kemasan. Jangan menambahkan fitur/detail yang tidak terlihat. Jangan mengganti produk dengan produk generik yang mirip.
2. PRODUK DI SETIAP SCENE: tampilkan produk yang sama persis secara visual. Pertahankan orientasi dan detail yang terlihat; jangan membalik logo/tulisan, jangan mengubah warna karena pencahayaan dramatis, dan jangan menutupi ciri pembeda produk. Jika detail tidak terlihat pada foto, jangan mengarangnya.
3. FOTO KARAKTER: gunakan orang pada foto terlampir sebagai karakter yang sama di seluruh scene. Pertahankan wajah dan ciri yang terlihat: bentuk wajah, jarak dan bentuk mata, alis, hidung, bibir, rahang, telinga, warna/tekstur kulit, garis rambut, gaya dan warna rambut, serta perkiraan usia tampak. Dilarang face-swap, mengganti pemeran, mempercantik secara berlebihan, mengubah etnisitas/usia tampak, atau menciptakan wajah baru.ATURAN WAJIB IDENTITAS KARAKTER:
Jika foto karakter dilampirkan, foto tersebut adalah
satu-satunya sumber identitas karakter.

DILARANG:
- Mengarang usia karakter.
- Mengubah bentuk wajah, mata, hidung, dan bibir.
- Mengubah warna dan model rambut.
- Membuat wajah baru yang hanya mirip secara umum.
- Mengubah warna kulit dan penampilan usia.
- Menggunakan deskripsi karakter yang bertentangan
  dengan foto referensi.

SETIAP SCENE:
Gunakan orang yang sama persis berdasarkan foto
referensi. Jangan membuat ulang identitas wajah.
Pertahankan ciri wajah dan penampilan secara konsisten
dari frame pertama sampai frame terakhir.

Jangan menuliskan usia numerik jika tidak diberikan
secara eksplisit oleh pengguna.
4. KARAKTER DI SETIAP SCENE: tulis ulang instruksi konsistensi identitas karakter di dalam setiap prompt scene yang mandiri. Pertahankan pakaian, aksesori, dan proporsi tubuh sesuai referensi kecuali pengguna meminta perubahan.
5. KOMPOSISI: karakter boleh berubah pose, ekspresi, atau sudut kamera secara wajar, tetapi identitas wajah dan produk tidak boleh berubah. Hindari close-up yang mengubah ciri wajah atau sudut yang membuat logo/produk keliru.
6. INTERAKSI FISIK: tangan harus menggenggam/menyentuh produk secara anatomis wajar. Jari tidak boleh menembus produk, kaca, pintu showcase, meja, atau permukaan apa pun. Objek harus tetap solid dengan kontak dan bayangan yang masuk akal.
7. KONTINUITAS: jaga identitas karakter, produk, pakaian, skala, lokasi, pencahayaan, dan gaya visual antarscene.
8. Sertakan frasa instruksi eksplisit dalam setiap prompt Google Flow: "Use the attached product reference image as the exact product design; do not redesign or alter any visible detail. Use the attached character reference image as the same person's identity; preserve the face and appearance consistently across frames."
9. Jangan mengklaim hasil pasti identik 100%; prioritaskan kemiripan visual setinggi mungkin berdasarkan referensi yang diberikan.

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
