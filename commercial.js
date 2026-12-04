"use strict";

const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

module.exports = function installCommercial(app) {
  const required = ["DATABASE_URL", "AUTH_TOKEN_SECRET", "ADMIN_EMAIL", "ADMIN_SETUP_TOKEN"];
  for (const key of required) {
    if (!process.env[key]) throw new Error("Variable Railway belum diatur: " + key);
  }

  if (process.env.AUTH_TOKEN_SECRET.length < 32) {
    throw new Error("AUTH_TOKEN_SECRET minimal 32 karakter.");
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    max: 5
  });

  const secret = process.env.AUTH_TOKEN_SECRET;
  const adminEmail = process.env.ADMIN_EMAIL.trim().toLowerCase();
  const generateLimit = Number(process.env.DAILY_GENERATIONS_LIMIT || 10);
  const previewLimit = Number(process.env.DAILY_PREVIEWS_LIMIT || 3);

  const ready = pool.query(`
    CREATE TABLE IF NOT EXISTS bt_users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      lifetime_access BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS bt_usage (
      user_id BIGINT REFERENCES bt_users(id) ON DELETE CASCADE,
      usage_date DATE DEFAULT CURRENT_DATE,
      generations INTEGER DEFAULT 0,
      previews INTEGER DEFAULT 0,
      PRIMARY KEY(user_id, usage_date)
    );

    CREATE TABLE IF NOT EXISTS bt_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  function token(id) {
    const body = Buffer.from(JSON.stringify({
      id,
      exp: Math.floor(Date.now() / 1000) + 604800
    })).toString("base64url");

    const signature = crypto
      .createHmac("sha256", secret)
      .update(body)
      .digest("base64url");

    return body + "." + signature;
  }

  function verify(value) {
    try {
      const [body, signature] = value.split(".");
      const expected = crypto.createHmac("sha256", secret)
        .update(body).digest();
      const actual = Buffer.from(signature, "base64url");

      if (actual.length !== expected.length ||
          !crypto.timingSafeEqual(actual, expected)) return null;

      const data = JSON.parse(Buffer.from(body, "base64url").toString());
      if (data.exp < Date.now() / 1000) return null;
      return data;
    } catch {
      return null;
    }
  }

  async function getUser(req) {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) return null;

    const data = verify(header.slice(7));
    if (!data) return null;

    const result = await pool.query(
      "SELECT id,email,role,lifetime_access FROM bt_users WHERE id=$1",
      [data.id]
    );

    return result.rows[0] || null;
  }

  function safeEqual(a, b) {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  }

  app.post("/api/account/register", async (req, res) => {
    try {
      await ready;
      const email = String(req.body.email || "").trim().toLowerCase();
      const password = String(req.body.password || "");

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return res.status(400).json({ error: "Email tidak valid." });

      if (password.length < 10)
        return res.status(400).json({ error: "Password minimal 10 karakter." });

      const hash = await bcrypt.hash(password, 12);
      const result = await pool.query(
        "INSERT INTO bt_users(email,password_hash) VALUES($1,$2) RETURNING id,email,role,lifetime_access",
        [email, hash]
      );

      res.status(201).json({
        user: result.rows[0],
        token: token(result.rows[0].id)
      });
    } catch (e) {
      res.status(e.code === "23505" ? 409 : 500).json({
        error: e.code === "23505" ? "Email sudah terdaftar." : "Registrasi gagal."
      });
    }
  });

  app.post("/api/account/login", async (req, res) => {
    try {
      await ready;
      const email = String(req.body.email || "").trim().toLowerCase();
      const result = await pool.query(
        "SELECT * FROM bt_users WHERE email=$1", [email]
      );
      const user = result.rows[0];

      if (!user || !(await bcrypt.compare(
        String(req.body.password || ""), user.password_hash
      ))) return res.status(401).json({ error: "Email atau password salah." });

      res.json({
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          lifetime_access: user.lifetime_access
        },
        token: token(user.id)
      });
    } catch {
      res.status(500).json({ error: "Login gagal." });
    }
  });

  app.get("/api/account/me", async (req, res) => {
    try {
      await ready;
      const user = await getUser(req);
      if (!user) return res.status(401).json({ error: "Silakan login." });

      const result = await pool.query(
        "SELECT generations,previews FROM bt_usage WHERE user_id=$1 AND usage_date=CURRENT_DATE",
        [user.id]
      );

      res.json({
        user,
        usage: result.rows[0] || { generations: 0, previews: 0 },
        limits: { generations: generateLimit, previews: previewLimit }
      });
    } catch {
      res.status(503).json({ error: "Akun sementara tidak tersedia." });
    }
  });

  app.post("/api/account/admin/claim", async (req, res) => {
    const client = await pool.connect();
    try {
      await ready;
      const user = await getUser(req);
      if (!user) return res.status(401).json({ error: "Silakan login." });

      if (user.email !== adminEmail ||
          !safeEqual(req.body.setupToken || "", process.env.ADMIN_SETUP_TOKEN)) {
        return res.status(403).json({ error: "Data admin tidak cocok." });
      }

      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(734210987)");

      const check = await client.query(
        "SELECT value FROM bt_settings WHERE key='admin_bootstrapped'"
      );

      if (check.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Setup admin sudah digunakan." });
      }

      await client.query(
        "UPDATE bt_users SET role='admin',lifetime_access=TRUE WHERE id=$1",
        [user.id]
      );

      await client.query(
        "INSERT INTO bt_settings(key,value) VALUES('admin_bootstrapped','true')"
      );

      await client.query("COMMIT");
      res.json({ ok: true, message: "Admin aktif. Hapus ADMIN_SETUP_TOKEN dari Railway." });
    } catch (e) {
      await client.query("ROLLBACK");
      res.status(500).json({ error: "Setup admin gagal." });
    } finally {
      client.release();
    }
  });

  app.get("/api/account/admin/users", async (req, res) => {
    try {
      await ready;
      const user = await getUser(req);
      if (!user || user.role !== "admin")
        return res.status(403).json({ error: "Khusus admin." });

      const result = await pool.query(
        "SELECT id,email,role,lifetime_access,created_at FROM bt_users ORDER BY created_at DESC LIMIT 500"
      );
      res.json({ users: result.rows });
    } catch {
      res.status(500).json({ error: "Gagal mengambil pengguna." });
    }
  });

  app.post("/api/account/admin/users/:id/access", async (req, res) => {
    try {
      await ready;
      const user = await getUser(req);
      if (!user || user.role !== "admin")
        return res.status(403).json({ error: "Khusus admin." });

      const result = await pool.query(
        "UPDATE bt_users SET lifetime_access=$1 WHERE id=$2 RETURNING id,email,lifetime_access",
        [req.body.active === true, req.params.id]
      );

      if (!result.rowCount)
        return res.status(404).json({ error: "Pengguna tidak ditemukan." });

      res.json({ user: result.rows[0] });
    } catch {
      res.status(500).json({ error: "Gagal mengubah akses." });
    }
  });

  function quota(kind) {
    return async (req, res, next) => {
      let client;
      try {
        await ready;
        const user = await getUser(req);

        if (!user) return res.status(401).json({ error: "Silakan login." });
        if (!user.lifetime_access && user.role !== "admin")
          return res.status(403).json({ error: "Akses belum aktif. Hubungi admin." });if (user.role === "admin") {
  req.user = user;
  return next();
}

        const column = kind === "generate" ? "generations" : "previews";
        const limit = kind === "generate" ? generateLimit : previewLimit;

        client = await pool.connect();
        await client.query("BEGIN");

        const result = await client.query(`
          INSERT INTO bt_usage(user_id,usage_date,${column})
          VALUES($1,CURRENT_DATE,1)
          ON CONFLICT(user_id,usage_date)
          DO UPDATE SET ${column}=bt_usage.${column}+1
          WHERE bt_usage.${column} < $2
          RETURNING ${column}
        `, [user.id, limit]);

        if (!result.rowCount) {
          await client.query("ROLLBACK");
          return res.status(429).json({ error: "Kuota harian habis. Coba lagi besok." });
        }

        await client.query("COMMIT");
        req.user = user;
        next();
      } catch (e) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        res.status(503).json({ error: "Pemeriksaan kuota gagal." });
      } finally {
        if (client) client.release();
      }
    };
  }

  app.use("/api/generate", quota("generate"));
  app.use("/api/scene-preview", quota("preview"));

  console.log("BangThio Lifetime Access system installed.");
};
