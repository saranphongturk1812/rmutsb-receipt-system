// ดึงข้อมูลจาก Supabase Cloud เดิม (อ่านอย่างเดียว) เป็นไฟล์สำหรับ import-export.js
// ใช้: node export-cloud.js [ไฟล์ config]   (ปกติอ่าน URL และ key จาก ../supabase-config.js)
const fs = require("fs");
const path = require("path");

const configFile = process.argv[2] || path.join(__dirname, "..", "supabase-config.js");
const config = fs.readFileSync(configFile, "utf8");
const constant = (name) => {
  const m = config.match(new RegExp(`const ${name} = "([^"]+)"`));
  if (!m) throw new Error(`ไม่พบ ${name} ใน ${configFile}`);
  return m[1];
};
const url = constant("DEFAULT_SUPABASE_URL");
const key = constant("DEFAULT_SUPABASE_ANON_KEY");

async function readTable(table) {
  const res = await fetch(`${url}/rest/v1/${table}?select=*`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact" },
  });
  if (!res.ok) throw new Error(`อ่าน ${table} ไม่ได้: HTTP ${res.status} ${await res.text()}`);
  const rows = await res.json();
  const total = Number((res.headers.get("content-range") || "").split("/")[1]);
  if (rows.length !== total) throw new Error(`${table} ได้ ${rows.length} จาก ${total} แถว ข้อมูลไม่ครบ`);
  return rows;
}

(async () => {
  const app_state = await readTable("app_state");
  const profiles = await readTable("profiles");
  const main = app_state.find((row) => row.id === "main");
  if (!main) throw new Error("ไม่พบข้อมูลใบเสร็จ (แถว main)");

  const now = new Date().toISOString();
  const file = `rmutsb_supabase_full_export_${now.slice(0, 19).replace(/:/g, "")}.json`;
  fs.writeFileSync(file, JSON.stringify({ exported_at: now, source_supabase_url: url, app_state, profiles }), { mode: 0o600, flag: "wx" });
  console.log(`บันทึก ${file}`);
  console.log(`ใบเสร็จ ${(main.data.receipts || []).length} ใบ, ผู้ใช้ ${profiles.length} คน (มีข้อมูลส่วนบุคคลและรหัสผ่าน ลบไฟล์เมื่อย้ายเสร็จ)`);
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
