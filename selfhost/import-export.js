// แปลงไฟล์ rmutsb_supabase_full_export_*.json เป็น SQL สำหรับนำเข้า Supabase self-host
// ใช้: node import-export.js <ไฟล์.json> [--keep-email] | docker compose -p supabase exec -T db psql -U postgres -v ON_ERROR_STOP=1
// - ปิดการส่งอีเมลในข้อมูลที่นำเข้า กันชุดทดลองส่งถึงคนจริง (ใช้ --keep-email เมื่อย้ายขึ้นระบบจริง)
// - ถ้าฐานข้อมูลมีแถวเดิมอยู่แล้ว จะหยุดและยกเลิกทั้งหมด ไม่เขียนทับ
const fs = require("fs");
const crypto = require("crypto");
const [file, flag] = process.argv.slice(2);
const dump = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
if (!Array.isArray(dump.app_state) || !Array.isArray(dump.profiles)) throw new Error("รูปแบบไฟล์ไม่ถูกต้อง");

if (flag !== "--keep-email") {
  for (const row of dump.app_state) {
    if (row.data.emailConfig) Object.assign(row.data.emailConfig, { enabled: false, webhookUrl: "" });
  }
}

const tag = `$j${crypto.randomBytes(8).toString("hex")}$`;
const insert = (table, columns, rows) =>
  `insert into public.${table} (${columns}) select ${columns} from jsonb_populate_recordset(null::public.${table}, ${tag}${JSON.stringify(rows)}${tag}::jsonb);`;

console.log("begin;");
console.log(insert("app_state", "id, data, updated_at", dump.app_state));
console.log(insert("profiles", "user_id, username, password, email, role, permission_level, display_name, staff_code, position, active, created_at, updated_at", dump.profiles));
console.log("commit;");
