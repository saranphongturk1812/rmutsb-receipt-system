// ตั้งรหัสผ่านชั่วคราวแบบสุ่ม ผู้ใช้ต้องเปลี่ยนเมื่อล็อกอินครั้งแรก
//   docker exec rmutsb-receipt-api node reset-password.js <username>
//   docker exec rmutsb-receipt-api node reset-password.js --all
const crypto = require("crypto");
const { Client } = require("pg");
const { absorbPlaintext, loadState, setCredential } = require("./auth");

(async () => {
  const who = process.argv[2];
  if (!who) throw new Error("ระบุ username หรือ --all");
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query("begin");
    await absorbPlaintext(c);
    const state = await loadState(c);
    const users = ((state && state.data.users) || []).filter(
      (u) => who === "--all" || String(u.username || "").toLowerCase() === who.toLowerCase()
    );
    if (!users.length) throw new Error("ไม่พบผู้ใช้งาน");
    const out = [];
    for (const u of users) {
      const password = crypto.randomBytes(9).toString("base64url");
      await setCredential(c, u, password, true);
      out.push(`${u.username},${password}`);
    }
    await c.query("commit");
    console.log("username,temporary_password\n" + out.join("\n"));
  } finally {
    await c.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
