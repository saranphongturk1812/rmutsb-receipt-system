// สร้างหน้าเว็บชุดทดลองที่ชี้มา Supabase ในเครื่อง ไม่แตะฐานข้อมูลจริง
// ใช้: node build-local-web.js <โฟลเดอร์ repo> <โฟลเดอร์ปลายทาง> <ANON_KEY>
const fs = require("fs");
const path = require("path");
const [src, out, anonKey] = process.argv.slice(2);

const config = fs.readFileSync(path.join(src, "supabase-config.js"), "utf8");
const constant = (name) => {
  const m = config.match(new RegExp(`const ${name} = "([^"]+)"`));
  if (!m) throw new Error(`ไม่พบ ${name} ใน supabase-config.js`);
  return m[1];
};
const replacements = [
  [constant("DEFAULT_SUPABASE_URL"), "http://localhost"],
  [constant("DEFAULT_SUPABASE_ANON_KEY"), anonKey],
  [constant("DEFAULT_GAS_URL"), "http://localhost/gas"],
  ["https://646fpng6d6-creator.github.io/rmutsb-receipt-system/", "http://localhost:8080/"],
  ["https://646fpng6d6-creator.github.io/rmutsb-receipt-test/", "http://localhost:8080/"],
];

fs.mkdirSync(out, { recursive: true });
for (const file of ["index.html", "hub.html", "supabase-config.js"]) {
  let text = fs.readFileSync(path.join(src, file), "utf8");
  for (const [from, to] of replacements) text = text.split(from).join(to);
  // กันพลาด: ต้องไม่เหลือที่อยู่ของระบบจริง
  const left = text.match(/https:\/\/(?!x{20})[a-z0-9]{20}\.supabase\.co|macros\/s\/AKfycb[\w-]{20,}/g);
  if (left) throw new Error(`${file} ยังมีที่อยู่ระบบจริง: ${left.join(", ")}`);
  fs.writeFileSync(path.join(out, file), text);
}
