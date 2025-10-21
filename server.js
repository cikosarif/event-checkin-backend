import express from "express";
import { Pool } from "pg";
import cors from "cors";
import QRCode from "qrcode";
import { v4 as uuidv4 } from "uuid";
import crypto from "crypto";
import dotenv from "dotenv";
dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const SECRET = process.env.QR_SECRET;

function sign(payload) {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

// Add attendee + generate QR
app.post("/api/create", async (req, res) => {
  const { name, email } = req.body;
  if (!name) return res.status(400).json({ error: "Name required" });

  const id = uuidv4();
  const payload = JSON.stringify({ id });
  const sig = sign(payload);
  const token = Buffer.from(payload).toString("base64url") + "." + sig;
  const qrDataUrl = await QRCode.toDataURL(token);

  await pool.query(
    `INSERT INTO attendees (id, name, email, token) VALUES ($1,$2,$3,$4)`,
    [id, name, email, token]
  );

  res.json({ id, name, email, qrDataUrl });
});

// Get attendees
app.get("/api/attendees", async (_, res) => {
  const { rows } = await pool.query("SELECT * FROM attendees ORDER BY name ASC");
  res.json(rows);
});

// Verify QR
app.post("/api/verify", async (req, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: "Token required" });

  try {
    const [b64, sig] = token.split(".");
    const payload = Buffer.from(b64, "base64url").toString();
    if (sign(payload) !== sig) return res.status(400).json({ error: "Invalid signature" });

    const { id } = JSON.parse(payload);
    const { rows } = await pool.query("SELECT * FROM attendees WHERE id=$1", [id]);
    const user = rows[0];
    if (!user) return res.json({ status: "not_registered" });
    if (user.checked_in_at)
      return res.json({ status: "already_checked_in", name: user.name, time: user.checked_in_at });

    const now = new Date();
    await pool.query("UPDATE attendees SET checked_in_at=$1 WHERE id=$2", [now, id]);
    res.json({ status: "ok", name: user.name, time: now });
  } catch {
    res.status(400).json({ error: "Invalid token" });
  }
});

app.listen(process.env.PORT || 4000, () =>
  console.log(`✅ Server running on port ${process.env.PORT || 4000}`)
);
