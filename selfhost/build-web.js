// สร้างหน้าเว็บใบเสร็จที่ชี้มา Supabase ชุดนี้ แทนฐานข้อมูล Cloud เดิม
// ใช้: node build-web.js <โฟลเดอร์ repo> <โฟลเดอร์ปลายทาง> <ANON_KEY> <URL ของ Supabase> <URL ของหน้าเว็บ>
const fs = require("fs");
const path = require("path");
const [src, out, anonKey, apiUrl, webUrl] = process.argv.slice(2);
if (!webUrl) throw new Error("ระบุ argument ไม่ครบ");

const config = fs.readFileSync(path.join(src, "supabase-config.js"), "utf8");
const constant = (name) => {
  const m = config.match(new RegExp(`const ${name} = "([^"]+)"`));
  if (!m) throw new Error(`ไม่พบ ${name} ใน supabase-config.js`);
  return m[1];
};
const replacements = [
  [constant("DEFAULT_SUPABASE_URL"), apiUrl],
  [constant("DEFAULT_SUPABASE_ANON_KEY"), anonKey],
  [constant("DEFAULT_GAS_URL"), `${apiUrl}/gas`],
  ["https://646fpng6d6-creator.github.io/rmutsb-receipt-system/", `${webUrl}/`],
];
// เฉพาะชุดทดลอง: บนโดเมนจริงต้องคงลิงก์ระบบทดลองไว้ กันข้อมูลทดสอบเข้าระบบจริง
if (apiUrl === "http://localhost") {
  replacements.push(["https://646fpng6d6-creator.github.io/rmutsb-receipt-test/", `${webUrl}/`]);
}

fs.mkdirSync(out, { recursive: true });
for (const file of ["index.html", "hub.html", "supabase-config.js"]) {
  let text = fs.readFileSync(path.join(src, file), "utf8");
  for (const [from, to] of replacements) text = text.split(from).join(to);
  // กันพลาด: ต้องไม่เหลือที่อยู่ของระบบจริง
  const left = text.match(/https:\/\/(?!x{20})[a-z0-9]{20}\.supabase\.co|macros\/s\/AKfycb[\w-]{20,}/g);
  if (left) throw new Error(`${file} ยังมีที่อยู่ระบบเดิม: ${left.join(", ")}`);
  fs.writeFileSync(path.join(out, file), text);
}
// แบบฟอร์มที่หน้าเว็บให้ดาวน์โหลด
for (const ext of ["csv", "xlsx"]) {
  const form = `แบบฟอร์มนำเข้ารายชื่อออกใบเสร็จ_RMUTSB.${ext}`;
  fs.copyFileSync(path.join(src, form), path.join(out, form));
}
