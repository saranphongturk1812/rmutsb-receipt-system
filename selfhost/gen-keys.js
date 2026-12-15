// สร้าง secret และ JWT (ANON_KEY / SERVICE_ROLE_KEY) สำหรับ Supabase self-host
// ใช้: node gen-keys.js   -> พิมพ์ค่าแบบ KEY=VALUE ออกทาง stdout
const crypto = require("crypto");

const rand = (n) => crypto.randomBytes(n).toString("hex");
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

function signJwt(payload, secret) {
  const head = b64url({ alg: "HS256", typ: "JWT" });
  const body = b64url(payload);
  const sig = crypto.createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

const jwtSecret = rand(32);
const iat = Math.floor(Date.now() / 1000);
const exp = iat + 10 * 365 * 24 * 3600; // 10 ปี

const out = {
  POSTGRES_PASSWORD: rand(24),
  JWT_SECRET: jwtSecret,
  ANON_KEY: signJwt({ role: "anon", iss: "supabase", iat, exp }, jwtSecret),
  SERVICE_ROLE_KEY: signJwt({ role: "service_role", iss: "supabase", iat, exp }, jwtSecret),
  DASHBOARD_PASSWORD: rand(16),
  SECRET_KEY_BASE: rand(32),
  VAULT_ENC_KEY: rand(16), // 32 ตัวอักษร
  PG_META_CRYPTO_KEY: rand(16),
  REALTIME_DB_ENC_KEY: rand(8), // 16 ตัวอักษร
  S3_PROTOCOL_ACCESS_KEY_ID: rand(16),
  S3_PROTOCOL_ACCESS_KEY_SECRET: rand(32),
  MINIO_ROOT_PASSWORD: rand(16),
  LOGFLARE_PUBLIC_ACCESS_TOKEN: rand(24),
  LOGFLARE_PRIVATE_ACCESS_TOKEN: rand(24),
};

for (const [k, v] of Object.entries(out)) console.log(`${k}=${v}`);
