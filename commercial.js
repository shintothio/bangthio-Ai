"use strict";
const express = require("express");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

module.exports = function installCommercial(app) {
  if (!process.env.DATABASE_URL) {
    console.warn("Commercial accounts disabled: DATABASE_URL is missing.");
    return;
  }
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });
  const router = express.Router();
  const tokenSecret = process.env.AUTH_TOKEN_SECRET;
  const adminEmail = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const adminSetupToken = process.env.ADMIN_SETUP_TOKEN || "";
  const dailyGenerate = Math.max(1, Number(process.env.DAILY_GENERATIONS_LIMIT || 10));
  const dailyPreview = Math.max(0, Number(process.env.DAILY_PREVIEWS_LIMIT || 3));
  const tokenTtl = 60 * 60 * 24 * 7;

  if (!tokenSecret || tokenSecret.length < 32) {
    console.error("Set AUTH_TOKEN_SECRET to a random secret of at least 32 characters.");
    return;
  }

  const schema = `
  CREATE TABLE IF NOT EXISTS bt_users (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    lifetime_access BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS bt_usage (
    user_id BIGINT NOT NULL REFERENCES bt_users(id) ON DELETE CASCADE,
    usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
    generations INTEGER NOT NULL DEFAULT 0,
    previews INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(user_id, usage_date)
  );
  CREATE TABLE IF NOT EXISTS bt_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );`;
  const ready = pool.query(schema).then(() => console.log("BangThio commercial tables ready."))
    .catch(e => console.error("Commercial database initialization failed:", e.message));

  function sign(payload) {
    const body = Buffer.from(JSON.stringify({...payload, exp: Math.floor(Date.now()/1000)+tokenTtl})).toString("base64url");
    const sig = crypto.createHmac("sha256", tokenSecret).update(body).digest("base64url");
    return body+"."+sig;
  }
  function verify(token) {
    if (!token || typeof token !== "string") return null;
    const [body, sig] = token.split(".");
    if (!body || !sig) return null;
    const expected = crypto.createHmac("sha256", tokenSecret).update(body).digest();
    let actual; try { actual = Buffer.from(sig, "base64url"); } catch { return null; }
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    try {
      const data = JSON.parse(Buffer.from(body, "base64url").toString());
      if (data.exp < Math.floor(Date.now()/1000)) return null;
      return data;
    } catch { return null; }
  }
  async function currentUser(req) {
    const h = req.headers.authorization || "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : "";
    const data = verify(token);
    if (!data) return null;
    const q = await pool.query("SELECT id,email,role,lifetime_access FROM bt_users WHERE id=$1", [data.id]);
    return q.rows[0] || null;
  }
  const auth = async (req,res,next) => {
    try {
      await ready;
      const user = await currentUser(req);
      if (!user) return res.status(401).json({error:"Silakan login terlebih dahulu."});
      req.user = user; next();
    } catch(e) { console.error(e); res.status(503).json({error:"Layanan akun sementara tidak tersedia."}); }
  };
  function safeEqual(a,b) {
    const aa=Buffer.from(String(a)), bb=Buffer.from(String(b));
    return aa.length===bb.length && crypto.timingSafeEqual(aa,bb);
  }

  router.post("/register", async (req,res) => {
    try {
      await ready;
      const email=String(req.body.email||"").trim().toLowerCase();
      const password=String(req.body.password||"");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:"Format email tidak valid."});
      if (password.length < 10 || password.length > 200) return res.status(400).json({error:"Password minimal 10 karakter."});
      const hash=await bcrypt.hash(password,12);
      const q=await pool.query("INSERT INTO bt_users(email,password_hash) VALUES($1,$2) RETURNING id,email,role,lifetime_access",[email,hash]);
      res.status(201).json({user:q.rows[0],token:sign({id:q.rows[0].id})});
    } catch(e) {
      if (e.code==="23505") return res.status(409).json({error:"Email sudah terdaftar."});
      console.error(e); res.status(500).json({error:"Registrasi gagal."});
    }
  });
  router.post("/login", async (req,res) => {
    try {
      await ready;
      const email=String(req.body.email||"").trim().toLowerCase();
      const q=await pool.query("SELECT * FROM bt_users WHERE email=$1",[email]);
      const user=q.rows[0];
      if (!user || !(await bcrypt.compare(String(req.body.password||""),user.password_hash))) return res.status(401).json({error:"Email atau password salah."});
      res.json({user:{id:user.id,email:user.email,role:user.role,lifetime_access:user.lifetime_access},token:sign({id:user.id})});
    } catch(e) { console.error(e); res.status(500).json({error:"Login gagal."}); }
  });
  router.get("/me", auth, async (req,res) => {
    const u=req.user;
    const q=await pool.query("SELECT generations,previews FROM bt_usage WHERE user_id=$1 AND usage_date=CURRENT_DATE",[u.id]);
    const usage=q.rows[0]||{generations:0,previews:0};
    res.json({user:u,usage:{generations:Number(usage.generations),previews:Number(usage.previews)},limits:{generations:dailyGenerate,previews:dailyPreview}});
  });
  router.post("/admin/claim", auth, async (req,res) => {
    try {
      await ready;
      const claimed=await pool.query("SELECT value FROM bt_settings WHERE key='admin_bootstrapped'");
      if (claimed.rowCount) return res.status(409).json({error:"Setup admin sudah pernah digunakan."});
      if (!adminEmail || req.user.email!==adminEmail || !adminSetupToken || !safeEqual(req.body.setupToken||"",adminSetupToken)) return res.status(403).json({error:"Email atau token setup admin tidak cocok."});
      const client=await pool.connect();
      try {
        await client.query("BEGIN");
        const check=await client.query("SELECT value FROM bt_settings WHERE key='admin_bootstrapped' FOR UPDATE");
        if (check.rowCount) { await client.query("ROLLBACK"); return res.status(409).json({error:"Setup admin sudah digunakan."}); }
        await client.query("UPDATE bt_users SET role='admin',lifetime_access=TRUE WHERE id=$1",[req.user.id]);
        await client.query("INSERT INTO bt_settings(key,value) VALUES('admin_bootstrapped','true')");
        await client.query("COMMIT");
      } catch(e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
      res.json({ok:true,message:"Akun admin aktif. Hapus ADMIN_SETUP_TOKEN dari Railway Variables sekarang."});
    } catch(e) { console.error(e); res.status(500).json({error:"Setup admin gagal."}); }
  });
  router.get("/admin/users", auth, async (req,res) => {
    if (req.user.role!=="admin") return res.status(403).json({error:"Khusus admin."});
    const q=await pool.query("SELECT id,email,role,lifetime_access,created_at FROM bt_users ORDER BY created_at DESC LIMIT 500");
    res.json({users:q.rows});
  });
  router.post("/admin/users/:id/access", auth, async (req,res) => {
    if (req.user.role!=="admin") return res.status(403).json({error:"Khusus admin."});
    const active=req.body.active===true;
    const q=await pool.query("UPDATE bt_users SET lifetime_access=$1 WHERE id=$2 RETURNING id,email,lifetime_access",[active,req.params.id]);
    if (!q.rowCount) return res.status(404).json({error:"Pengguna tidak ditemukan."});
    res.json({user:q.rows[0]});
  });
  router.get("/admin/usage", auth, async (req,res) => {
    if (req.user.role!=="admin") return res.status(403).json({error:"Khusus admin."});
    const q=await pool.query("SELECT u.email,x.usage_date,x.generations,x.previews FROM bt_usage x JOIN bt_users u ON u.id=x.user_id ORDER BY x.usage_date DESC,u.email LIMIT 1000");
    res.json({usage:q.rows});
  });

  app.use("/api/account", express.json({limit:"32kb"}), router);

  async function charge(req,res,next,kind) {
    try {
      await ready;
      const user=await currentUser(req);
      if (!user) return res.status(401).json({error:"Login diperlukan untuk menggunakan AI."});
      if (!user.lifetime_access && user.role!=="admin") return res.status(403).json({error:"Akses belum aktif. Hubungi admin setelah pembayaran diverifikasi."});
      const column=kind==="generate"?"generations":"previews";
      const limit=kind==="generate"?dailyGenerate:dailyPreview;
      const client=await pool.connect();
      try {
        await client.query("BEGIN");
        const q=await client.query(
          `INSERT INTO bt_usage(user_id,usage_date,${column}) VALUES($1,CURRENT_DATE,1)
           ON CONFLICT(user_id,usage_date) DO UPDATE SET ${column}=bt_usage.${column}+1
           WHERE bt_usage.${column} < $2 RETURNING ${column}`,
          [user.id,limit]
        );
        if (!q.rowCount) { await client.query("ROLLBACK"); return res.status(429).json({error:`Batas ${kind==="generate"?"pembuatan konten":"preview gambar"} harian tercapai (${limit}/hari). Coba lagi besok.`}); }
        await client.query("COMMIT");
      } catch(e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
      req.user=user; req.btUsageKind=kind; next();
    } catch(e) { console.error("Usage check failed:",e); res.status(503).json({error:"Pemeriksaan kuota gagal. Coba lagi."}); }
  }
  app.use("/api/generate", chargeMiddleware("generate"));
  app.use("/api/scene-preview", chargeMiddleware("preview"));

  function chargeMiddleware(kind) {
    return async (req,res,next) => {
      try {
        await ready;
        const user=await currentUser(req);
        if (!user) return res.status(401).json({error:"Login diperlukan untuk menggunakan AI."});
        if (!user.lifetime_access && user.role!=="admin") return res.status(403).json({error:"Akses belum aktif. Hubungi admin setelah pembayaran diverifikasi."});
        const col=kind==="generate"?"generations":"previews";
        const lim=kind==="generate"?dailyGenerate:dailyPreview;
        const c=await pool.connect();
        try {
          await c.query("BEGIN");
          const q=await c.query(`INSERT INTO bt_usage(user_id,usage_date,${col}) VALUES($1,CURRENT_DATE,1) ON CONFLICT(user_id,usage_date) DO UPDATE SET ${col}=bt_usage.${col}+1 WHERE bt_usage.${col} < $2 RETURNING ${col}`,[user.id,lim]);
          if (!q.rowCount) { await c.query("ROLLBACK"); return res.status(429).json({error:`Kuota harian habis (${lim}/hari). Silakan coba besok.`}); }
          await c.query("COMMIT");
        } catch(e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
        req.user=user; next();
      } catch(e) { console.error(e); res.status(503).json({error:"Pemeriksaan akun/kuota gagal."}); }
    };
  }
  console.log("BangThio account and quota routes installed.");
};
