/**
 * การยืนยันตัวตนและการบันทึก app_state ฝั่งเซิร์ฟเวอร์
 * - รหัสผ่านเก็บเป็น scrypt hash ใน gas.credentials ไม่อยู่ใน app_state
 * - token เป็น JWT ที่ลงนามด้วย JWT_SECRET ของ Supabase จึงใช้กับ PostgREST และ Realtime ได้ (ดู supabase/secure.sql)
 */
const crypto = require("crypto");
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);

const TOKEN_TTL_S = 12 * 3600;
const MAX_FAILED = 10;
const LOCK_MINUTES = 5;
const STATE_ID = "main";

class HttpError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// ======================== รหัสผ่าน ========================

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 32);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

async function verifyPassword(password, stored) {
  const [, salt, key] = String(stored).split("$");
  const expected = Buffer.from(key, "base64");
  return crypto.timingSafeEqual(await scrypt(password, Buffer.from(salt, "base64"), expected.length), expected);
}

// ใช้เมื่อไม่พบบัญชี เพื่อให้เวลาตอบใกล้เคียงกัน
const dummyHash = hashPassword(crypto.randomBytes(16).toString("hex"));

const lower = (v) => String(v || "").trim().toLowerCase();

function checkPasswordPolicy(password, user) {
  const p = String(password || "");
  if (p.length < 8) throw new HttpError(400, "รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร");
  if (p.length > 200) throw new HttpError(400, "รหัสผ่านยาวเกินไป");
  const own = [user.username, user.staff_code, user.email].map(lower).filter(Boolean);
  const guessable = /^(user|admin|aud|stf|viewer|rmus|rmutsb|password)?\d*$/i.test(p) || /^(.)\1+$/.test(p);
  if (guessable || own.includes(lower(p))) throw new HttpError(400, "รหัสผ่านเดาง่ายเกินไป กรุณาตั้งใหม่");
}

// ======================== TOKEN ========================

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (input) => crypto.createHmac("sha256", process.env.JWT_SECRET).update(input).digest();

function issueToken(userId, version) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + TOKEN_TTL_S;
  const body = `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
    role: "authenticated", aud: "authenticated", iss: "receipt-api", iat, exp,
    receipt_uid: userId, receipt_ver: String(version),
  })}`;
  return { token: `${body}.${sign(body).toString("base64url")}`, expires_at: exp * 1000 };
}

function readToken(req) {
  const m = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(req.headers.authorization || "");
  if (!m) return null;
  const sig = Buffer.from(m[3], "base64url");
  const good = sign(`${m[1]}.${m[2]}`);
  if (sig.length !== good.length || !crypto.timingSafeEqual(sig, good)) return null;
  const claims = JSON.parse(Buffer.from(m[2], "base64url").toString("utf8"));
  // ANON_KEY ลงนามด้วย secret เดียวกัน จึงต้องตรวจ iss ด้วย
  if (claims.iss !== "receipt-api" || !(claims.exp * 1000 > Date.now())) return null;
  return claims;
}

async function requireSession(db, req) {
  const claims = readToken(req);
  if (claims) {
    const { rows } = await db.query(
      "select * from gas.credentials where user_id = $1 and active and not must_change", [claims.receipt_uid]
    );
    if (rows[0] && String(rows[0].token_version) === claims.receipt_ver) return rows[0];
  }
  throw new HttpError(401, "เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่");
}

function requireAdmin(session) {
  if (session.role !== "admin") throw new HttpError(403, "เฉพาะผู้ดูแลระบบเท่านั้น");
}

// ======================== STATE ========================

// เอารหัสผ่านออกจากข้อมูลทุกครั้งก่อนเขียน รวมถึงเนื้อหาอีเมลที่แจ้งรหัสผ่าน
function stripSecrets(data) {
  (data.users || []).forEach((u) => u && delete u.password);
  if (data.admin) delete data.admin.adminPassword;
  (data.emailLogs || []).forEach((l) => {
    if (l && l.type === "user_credentials") { l.htmlContent = ""; l.textContent = "(ไม่เก็บเนื้อหา เพราะมีรหัสผ่าน)"; }
  });
  return data;
}

async function loadState(c, id = STATE_ID) {
  const { rows } = await c.query("select data, updated_at from public.app_state where id = $1", [id]);
  return rows[0] || null;
}

async function writeState(c, data, id = STATE_ID) {
  const { rows } = await c.query(
    `insert into public.app_state (id, data, updated_at) values ($1, $2, date_trunc('milliseconds', clock_timestamp()))
     on conflict (id) do update set data = excluded.data, updated_at = excluded.updated_at returning updated_at`,
    [id, JSON.stringify(stripSecrets(data))]
  );
  return rows[0].updated_at.toISOString();
}

const accessOf = (u) => ({
  role: u.role === "admin" ? "admin" : "user",
  permission_level: u.role === "admin" ? "full" : (u.permission_level === "viewer" ? "viewer" : "issuer"),
  active: u.active !== false,
});

async function setCredential(c, user, password, mustChange) {
  const a = accessOf(user);
  await c.query(
    `insert into gas.credentials (user_id, password_hash, must_change, role, permission_level, active)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (user_id) do update set password_hash = excluded.password_hash, must_change = excluded.must_change,
       token_version = gas.credentials.token_version + 1, failed_count = 0, locked_until = null`,
    [user.user_id, await hashPassword(password), mustChange, a.role, a.permission_level, a.active]
  );
}

// ย้ายรหัสผ่านแบบข้อความธรรมดาที่มากับข้อมูลนำเข้าไปเป็น hash แล้วลบต้นฉบับ
async function absorbPlaintext(c) {
  const { rows } = await c.query(`
    select id from public.app_state
    where jsonb_path_exists(data, '$.users[*].password') or jsonb_path_exists(data, '$.admin.adminPassword')`);
  for (const { id } of rows) {
    const { data } = await loadState(c, id);
    if (id === STATE_ID) {
      const { rows: have } = await c.query("select user_id from gas.credentials");
      const known = new Set(have.map((r) => r.user_id));
      for (const u of data.users || []) {
        if (u && u.user_id && u.password && !known.has(u.user_id)) await setCredential(c, u, String(u.password).trim(), true);
      }
    }
    await writeState(c, data, id);
  }
  await c.query("update public.profiles set password = null where password is not null");
}

// ติดตั้งใหม่ที่ยังไม่มีข้อมูล: สร้างบัญชี Admin จาก INITIAL_ADMIN_PASSWORD เมื่อมีการล็อกอินครั้งแรก
async function bootstrapAdmin(c) {
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  if (!password || (await loadState(c))) return;
  const now = new Date().toISOString();
  const admin = {
    user_id: "admin-rmutsb-001", username: "Admin", email: "", role: "admin", permission_level: "full",
    display_name: "ผู้ดูแลระบบการเงิน มทร.สุวรรณภูมิ", staff_code: "ADM001",
    position: "นักวิชาการเงินและบัญชีชำนาญการ", active: true, created_at: now, updated_at: now,
  };
  await setCredential(c, admin, password, true);
  await writeState(c, { users: [admin] });
}

// ======================== LOGIN ========================

// คืนผลลัพธ์แทนการ throw เพื่อให้ transaction บันทึกจำนวนครั้งที่ผิดได้
async function login(c, { username, password, newPassword }) {
  const bad = { code: 401, status: "error", message: "ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง" };
  const id = lower(username);
  const pass = String(password || "").trim();
  if (!id || !pass || pass.length > 200) return bad;

  await bootstrapAdmin(c);
  await absorbPlaintext(c);
  const { rows } = await c.query("select data->'users' as users from public.app_state where id = $1", [STATE_ID]);
  const users = (rows[0] && rows[0].users) || [];
  const user = ["username", "staff_code", "email"].map((k) => users.find((u) => u && lower(u[k]) === id)).find(Boolean);
  const cred = user && (await c.query("select * from gas.credentials where user_id = $1", [user.user_id])).rows[0];
  if (!cred) { await verifyPassword(pass, await dummyHash); return bad; }

  if (cred.locked_until && cred.locked_until > new Date()) {
    return { code: 429, status: "error", message: `กรอกรหัสผ่านผิดหลายครั้ง กรุณารอ ${LOCK_MINUTES} นาทีแล้วลองใหม่` };
  }
  if (!(await verifyPassword(pass, cred.password_hash))) {
    const lock = cred.failed_count + 1 >= MAX_FAILED;
    await c.query(
      `update gas.credentials set failed_count = $2, locked_until = case when $3 then now() + $4 * interval '1 minute' end where user_id = $1`,
      [user.user_id, lock ? 0 : cred.failed_count + 1, lock, LOCK_MINUTES]
    );
    return bad;
  }
  if (!cred.active) return { code: 403, status: "error", message: "บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ" };

  let version = cred.token_version;
  if (cred.must_change) {
    const next = String(newPassword || "").trim();
    if (!next) return { status: "must_change", message: "กรุณาตั้งรหัสผ่านใหม่ก่อนเข้าใช้งาน" };
    if (next === pass) throw new HttpError(400, "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม");
    checkPasswordPolicy(next, user);
    await setCredential(c, user, next, false);
    version += 1;
  } else {
    await c.query("update gas.credentials set failed_count = 0, locked_until = null where user_id = $1", [user.user_id]);
  }
  return { status: "success", user_id: user.user_id, ...issueToken(user.user_id, version) };
}

// ======================== บันทึกข้อมูล ========================

const receiptKey = (r) => `${String(r.bookNo || "").trim()}|${parseInt(String(r.no || "").replace(/\D/g, ""), 10) || 0}`;

function assertNoNumberClash(current, incoming) {
  const byKey = new Map(current.map((r) => [receiptKey(r), r]));
  const seen = new Set();
  for (const r of incoming) {
    const k = receiptKey(r);
    const old = byKey.get(k);
    if (seen.has(k) || (old && old.id && r.id && old.id !== r.id)) {
      throw new HttpError(409, `ใบเสร็จเล่ม ${r.bookNo} เลขที่ ${r.no} ถูกออกไปแล้วจากเครื่องอื่น ระบบโหลดข้อมูลล่าสุดให้แล้ว กรุณาบันทึกอีกครั้ง`);
    }
    seen.add(k);
  }
}

const SELF_FIELDS = ["username", "display_name", "position", "email", "signatureDataUrl", "signatureScale", "updated_at"];
const CANCEL_FIELDS = ["status", "cancelReason", "cancelledAt", "cancelledBy"];

// ผู้ใช้ทั่วไป: เริ่มจากข้อมูลบนเซิร์ฟเวอร์ แล้วรับเฉพาะส่วนที่บทบาทนั้นทำได้
function mergeForUser(session, current, incoming) {
  const next = structuredClone(current);
  const mine = (next.users || []).find((u) => u && u.user_id === session.user_id);
  const sent = (incoming.users || []).find((u) => u && u.user_id === session.user_id);
  if (mine && sent) SELF_FIELDS.forEach((f) => { if (sent[f] !== undefined) mine[f] = sent[f]; });
  if (session.permission_level === "viewer") return next;

  next.receipts = Array.isArray(next.receipts) ? next.receipts : [];
  const sentReceipts = (Array.isArray(incoming.receipts) ? incoming.receipts : []).filter(Boolean);
  assertNoNumberClash(next.receipts, sentReceipts);
  const byKey = new Map(next.receipts.map((r) => [receiptKey(r), r]));
  const added = [];
  for (const r of sentReceipts) {
    const old = byKey.get(receiptKey(r));
    if (old) {
      if (r.status === "ยกเลิก" && old.status !== "ยกเลิก") CANCEL_FIELDS.forEach((f) => { old[f] = r[f]; });
      continue;
    }
    const book = (next.books || []).find((b) => b && b.bookNo === r.bookNo);
    const no = parseInt(String(r.no || "").replace(/\D/g, ""), 10) || 0;
    if (!book || book.closed || no < 1) throw new HttpError(409, `เล่ม ${r.bookNo || "-"} ปิดหรือไม่มีในระบบแล้ว กรุณาลองอีกครั้ง`);
    book.latest = Math.max(Number(book.latest) || 0, no);
    if (no > (Number(book.end) || 100)) book.end = Math.max((Number(book.end) || 100) + 500, no + 100);
    added.push(r);
  }
  next.receipts = [...added, ...next.receipts];
  return next;
}

function mergeForAdmin(current, incoming, base, currentUpdatedAt) {
  // แอดมินเขียนทับทั้งก้อน จึงต้องเริ่มจากข้อมูลล่าสุดเท่านั้น ไม่งั้นงานของเครื่องอื่นหาย
  if (!base || new Date(base).getTime() !== new Date(currentUpdatedAt).getTime()) {
    throw new HttpError(409, "มีเครื่องอื่นบันทึกข้อมูลก่อนหน้า ระบบโหลดข้อมูลล่าสุดให้แล้ว กรุณาบันทึกอีกครั้ง");
  }
  if (!Array.isArray(incoming.users) || !Array.isArray(incoming.receipts)) throw new HttpError(400, "ข้อมูลไม่ครบถ้วน");
  assertNoNumberClash(current.receipts || [], incoming.receipts.filter(Boolean));
  return incoming;
}

function assertUniqueLogins(users) {
  const owner = new Map();
  for (const u of users) {
    if (!u || !u.user_id) throw new HttpError(400, "มีผู้ใช้งานที่ไม่มีรหัสอ้างอิง");
    for (const v of new Set([u.username, u.staff_code, u.email].map(lower).filter(Boolean))) {
      if (owner.has(v) && owner.get(v) !== u.user_id) throw new HttpError(400, `"${v}" ถูกใช้กับผู้ใช้งานมากกว่าหนึ่งบัญชี`);
      owner.set(v, u.user_id);
    }
  }
}

async function saveAppState(c, session, payload) {
  const incoming = payload.data;
  if (!incoming || typeof incoming !== "object") throw new HttpError(400, "ไม่มีข้อมูลที่จะบันทึก");
  const row = await loadState(c);
  if (!row) throw new HttpError(409, "ยังไม่มีข้อมูลในระบบ");
  const isAdmin = session.role === "admin";
  const next = isAdmin
    ? mergeForAdmin(row.data, incoming, payload.base_updated_at, row.updated_at)
    : mergeForUser(session, row.data, incoming);

  // ตรวจชื่อซ้ำเฉพาะเมื่อข้อมูลล็อกอินเปลี่ยน ข้อมูลเดิมที่ซ้ำอยู่แล้วจะได้ไม่ขวางการออกใบเสร็จ
  const logins = (d) => JSON.stringify((d.users || []).map((u) => [u.user_id, lower(u.username), lower(u.staff_code), lower(u.email)]).sort());
  if (logins(next) !== logins(row.data)) assertUniqueLogins(next.users);

  if (isAdmin) {
    const self = next.users.find((u) => u.user_id === session.user_id);
    if (!self || self.role !== "admin" || self.active === false) throw new HttpError(400, "ไม่สามารถลบ ระงับ หรือลดสิทธิ์บัญชีที่กำลังใช้งานอยู่");
    for (const u of next.users) {
      const a = accessOf(u);
      await c.query(
        `update gas.credentials set role = $2, permission_level = $3, active = $4, token_version = token_version + 1
         where user_id = $1 and (role, permission_level, active) is distinct from ($2, $3, $4)`,
        [u.user_id, a.role, a.permission_level, a.active]
      );
    }
    await c.query("delete from gas.credentials where not (user_id = any($1))", [next.users.map((u) => u.user_id)]);
  }

  let fresh = {};
  for (const [userId, password] of Object.entries(payload.passwords || {})) {
    const isSelf = userId === session.user_id;
    if (!isSelf) requireAdmin(session);
    const user = next.users.find((u) => u.user_id === userId);
    if (!user) throw new HttpError(400, "ไม่พบผู้ใช้งานที่ต้องการตั้งรหัสผ่าน");
    checkPasswordPolicy(password, user);
    await setCredential(c, user, String(password), !isSelf);
    if (isSelf) fresh = issueToken(userId, session.token_version + 1);
  }
  return { status: "success", updated_at: await writeState(c, next), ...fresh };
}

module.exports = {
  HttpError, requireSession, requireAdmin, login, saveAppState, absorbPlaintext, loadState, setCredential, STATE_ID,
};
