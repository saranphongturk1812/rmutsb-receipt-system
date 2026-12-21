/**
 * RMUTSB Receipt API — ตัวแทน Google Apps Script สำหรับรันบน self-host
 * - API ข้อมูล: GET/POST แบบเดียวกับ google-apps-script.js (action=ping|getState|getReceipts|getTrueMaxNo,
 *   POST action=issueBatchReceipts|syncState|addReceipt|initSheet) เก็บข้อมูลใน Postgres แทน Google Sheet
 * - ส่งอีเมล: POST /mail รับ payload {to, toName, subject, html, text} แบบ webhook เดิม แล้วส่งผ่าน SMTP
 * - ล็อกอินและบันทึกหน้าเว็บ: POST action=login|saveAppState, GET action=me (ดู auth.js)
 * - ทุกคำขอยกเว้น ping และ login ต้องมี Authorization: Bearer <token> ส่วน API แบบ Apps Script เดิมเฉพาะแอดมิน
 * - ส่งออก: GET ?action=exportCsv ได้ไฟล์ CSV หัวคอลัมน์เดียวกับชีต "ใบเสร็จรับเงิน"
 */
const http = require("http");
const { Pool } = require("pg");
const nodemailer = require("nodemailer");
const auth = require("./auth");

if (!process.env.JWT_SECRET) throw new Error("ต้องตั้ง JWT_SECRET");

const PORT = Number(process.env.PORT || 8080);
const LOCK_KEY = 704001; // advisory lock แทน LockService
const LOCK_TIMEOUT_MS = 30000;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

const mailer = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || "false") === "true",
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    })
  : null;

// ======================== DB ========================

async function initDb() {
  await pool.query(`
    create schema if not exists gas;
    create table if not exists gas.system_state (
      id int primary key default 1 check (id = 1),
      data jsonb,
      updated_at text
    );
    create table if not exists gas.receipts (
      book_no text not null,
      no text not null,
      data jsonb not null,
      seq bigserial,
      primary key (book_no, no)
    );
  `);
}

const isRemovedBook = (b) => {
  const u = String(b || "").trim().toUpperCase();
  return u === "AN704001" || u.startsWith("TEST");
};
const numOf = (no) => parseInt(String(no || "0").replace(/\D/g, ""), 10) || 0;

async function loadSystemState(c) {
  const { rows } = await c.query("select data, updated_at from gas.system_state where id = 1");
  return rows[0] ? { data: rows[0].data, updated_at: rows[0].updated_at } : { data: null, updated_at: null };
}

async function saveSystemState(c, data, iso) {
  await c.query(
    `insert into gas.system_state (id, data, updated_at) values (1, $1, $2)
     on conflict (id) do update set data = excluded.data, updated_at = excluded.updated_at`,
    [JSON.stringify(data), iso]
  );
}

async function getReceiptsFromDb(c) {
  const { rows } = await c.query("select data from gas.receipts order by seq");
  return rows.map((r) => r.data);
}

async function upsertReceipts(c, receipts) {
  for (const r of receipts) {
    if (!r || !r.bookNo || !r.no) continue;
    await c.query(
      `insert into gas.receipts (book_no, no, data) values ($1, $2, $3)
       on conflict (book_no, no) do update set data = gas.receipts.data || excluded.data`,
      [String(r.bookNo).trim(), String(r.no).trim(), JSON.stringify(r)]
    );
  }
}

function bumpBookLatest(data) {
  if (!Array.isArray(data.books)) return;
  data.books.forEach((b) => {
    const nums = (data.receipts || []).filter((r) => r && r.bookNo === b.bookNo).map((r) => numOf(r.no));
    if (nums.length) {
      const maxNo = Math.max(...nums);
      if (maxNo > (Number(b.latest) || 0)) b.latest = maxNo;
    }
  });
}

// ======================== ACTIONS ========================

async function handleGet(params) {
  const action = params.get("action") || "getState";

  if (action === "ping") {
    return { status: "success", message: "RMUTSB Receipt API (self-host) is online", timestamp: new Date().toISOString() };
  }

  if (action === "getState") {
    const state = await loadSystemState(pool);
    const dbReceipts = await getReceiptsFromDb(pool);
    if (dbReceipts.length) {
      state.data = state.data || {};
      const map = new Map();
      (state.data.receipts || []).forEach((r) => r && map.set(`${r.bookNo || ""}-${r.no || ""}`, r));
      dbReceipts.forEach((sr) => {
        if (!sr || !sr.bookNo || !sr.no || isRemovedBook(sr.bookNo)) return;
        const k = `${sr.bookNo}-${sr.no}`;
        map.set(k, Object.assign({}, map.get(k) || {}, sr));
      });
      state.data.receipts = Array.from(map.values());
      bumpBookLatest(state.data);
    }
    return { status: "success", updated_at: state.updated_at || new Date().toISOString(), data: state.data || null };
  }

  if (action === "getReceipts") {
    const receipts = await getReceiptsFromDb(pool);
    return { status: "success", count: receipts.length, receipts };
  }

  if (action === "getTrueMaxNo") {
    const bookNo = params.get("bookNo") || "";
    const state = await loadSystemState(pool);
    const all = [...(await getReceiptsFromDb(pool)), ...((state.data && state.data.receipts) || [])];
    let maxNo = 0;
    all.forEach((r) => {
      if (r && (!bookNo || r.bookNo === bookNo)) maxNo = Math.max(maxNo, numOf(r.no));
    });
    return { status: "success", bookNo, maxNo };
  }

  return { status: "success", message: "RMUTSB Receipt System Web App is ready" };
}

async function withLock(fn) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local lock_timeout = ${LOCK_TIMEOUT_MS}`);
    try {
      await c.query("select pg_advisory_xact_lock($1)", [LOCK_KEY]);
    } catch (e) {
      await c.query("rollback");
      return {
        status: "error",
        message: "เซิร์ฟเวอร์กำลังประมวลผลคำขออื่นในเสี้ยววินาทีเดียวกัน (Lock Timeout) กรุณารอสักครู่แล้วลองอีกครั้ง",
      };
    }
    await c.query("set local lock_timeout = 0");
    const result = await fn(c);
    await c.query("commit");
    return result;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

const STANDARD_PREFIXES = ["นาย", "นาง", "นางสาว", "ดร.", "ผศ.", "รศ.", "ศ.", "ผศ.ดร.", "รศ.ดร."];

async function handlePost(payload) {
  const action = payload.action || "syncState";
  const nowIso = new Date().toISOString();

  if (action === "issueBatch" || action === "issueBatchReceipts") {
    const rows = payload.rows || payload.receipts || [];
    if (!Array.isArray(rows) || rows.length === 0) return { status: "error", message: "ไม่มีรายการใบเสร็จในชุดข้อมูล" };

    return withLock(async (c) => {
      const state = await loadSystemState(c);
      state.data = state.data || {};
      if (!Array.isArray(state.data.books)) state.data.books = [];
      if (!Array.isArray(state.data.receipts)) state.data.receipts = [];

      const reqBookNo = payload.bookNo || payload.targetBookNo;
      let idx = reqBookNo ? state.data.books.findIndex((b) => b && b.bookNo === reqBookNo) : -1;
      if (idx < 0) idx = state.data.books.findIndex((b) => b && b.active && !b.closed);
      if (idx < 0 && state.data.books.length > 0) idx = 0;
      if (idx < 0) {
        state.data.books.push({ bookNo: "RUS70001", start: 1, end: 1000, latest: 0, digits: 4, active: true });
        idx = state.data.books.length - 1;
      }
      const book = state.data.books[idx];
      const digits = Math.max(Number(book.digits || 4), 3);

      // เลขสูงสุดจริงจากทั้งตารางและ state
      const { rows: mx } = await c.query(
        "select coalesce(max(nullif(regexp_replace(no, '\\D', '', 'g'), '')::bigint), 0) as m from gas.receipts where book_no = $1",
        [book.bookNo]
      );
      let trueMax = Math.max(Number(book.latest || 0), Number(mx[0].m));
      state.data.receipts.forEach((r) => {
        if (r && r.bookNo === book.bookNo) trueMax = Math.max(trueMax, numOf(r.no));
      });

      const startBatchNo = Math.max(trueMax + 1, Number(book.start || 1));
      let running = startBatchNo;
      const baseTs = Date.now();
      const issuer = payload.issuer || {};
      const newReceipts = rows.map((row, i) => {
        const prefix = row.title ? (STANDARD_PREFIXES.includes(row.title) ? row.title : row.title + " ") : "";
        const amount = Number(row.amount || row.totalAmount) || 0;
        const rcp = {
          id: "rcp-" + baseTs + "-" + (i + 1) + "-" + Math.random().toString(36).substring(2, 6),
          bookNo: book.bookNo,
          no: String(running++).padStart(digits, "0"),
          status: "ปกติ",
          cancelReason: "",
          createdAt: new Date(baseTs + i * 20).toISOString(),
          date: row.transferDate || row.date || nowIso.slice(0, 10),
          time: row.transferTime || row.time || new Date().toTimeString().slice(0, 5),
          payerType: row.payerType || "บุคคลทั่วไป",
          paymentMethod: row.paymentMethod || "เงินโอน",
          payerBank: row.payerBank || "",
          universityBank: row.universityBank || "ธนาคารกรุงไทย (128-0-79185-3)",
          transferDate: row.transferDate || row.date || nowIso.slice(0, 10),
          transferTime: row.transferTime || "",
          title: row.title || "",
          firstName: row.firstName || "",
          lastName: row.lastName || "",
          payerFullName:
            row.payerFullName || `${prefix}${row.firstName || ""}${row.lastName ? " " + row.lastName : ""}`.trim(),
          detailLine1: row.detailLine1 || "",
          studentCode: "",
          detailLine2: row.detailLine2 || "",
          items:
            Array.isArray(row.items) && row.items.length > 0
              ? row.items
              : [{ paymentItem: row.paymentItem || "ค่าลงทะเบียน", projectName: row.projectName || "โครงการอบรม", amount }],
          totalAmount: amount,
          issuerName: row.issuerName || issuer.name || "เจ้าหน้าที่",
          issuerStaffCode: row.issuerStaffCode || issuer.staffCode || "",
          issuerPosition: row.issuerPosition || issuer.position || "นักวิชาการเงินและบัญชีชำนาญการ",
          issuerSignatureDataUrl: row.issuerSignatureDataUrl || issuer.signatureDataUrl || "",
          issuerSignatureScale: row.issuerSignatureScale || issuer.signatureScale || 100,
        };
        return rcp;
      });

      await upsertReceipts(c, newReceipts);

      const endBatchNo = running - 1;
      book.latest = endBatchNo;
      if (endBatchNo > (Number(book.end) || 100)) {
        book.end = Math.max((Number(book.end) || 100) + 500, endBatchNo + 100);
      }
      state.data.receipts = [...newReceipts, ...state.data.receipts];
      await saveSystemState(c, state.data, nowIso);

      return {
        status: "success",
        message: "ออกใบเสร็จรับเงินเป็นชุดสำเร็จแบบ Atomic Lock",
        count: newReceipts.length,
        bookNo: book.bookNo,
        startNo: String(startBatchNo).padStart(digits, "0"),
        endNo: String(endBatchNo).padStart(digits, "0"),
        receipts: newReceipts,
        updated_at: nowIso,
      };
    });
  }

  if (action === "syncState" || action === "saveState") {
    const data = payload.data || payload.appState || payload;
    return withLock(async (c) => {
      // ลบเล่มที่ถูกเอาออกจากระบบ (พฤติกรรมเดียวกับการเขียนชีตใหม่ในสคริปต์เดิม)
      await c.query("delete from gas.receipts where upper(trim(book_no)) = 'AN704001' or upper(trim(book_no)) like 'TEST%'");
      await upsertReceipts(c, Array.isArray(data.receipts) ? data.receipts : []);
      data.receipts = await getReceiptsFromDb(c);
      bumpBookLatest(data);
      await saveSystemState(c, data, nowIso);
      return {
        status: "success",
        message: "บันทึกและผสานข้อมูลสำเร็จ",
        receiptsCount: data.receipts.length,
        updated_at: nowIso,
      };
    });
  }

  if (action === "addReceipt") {
    if (!payload.receipt) return { status: "error", message: "No receipt object provided" };
    return withLock(async (c) => {
      await upsertReceipts(c, [payload.receipt]);
      if (payload.appState) await saveSystemState(c, payload.appState, nowIso);
      return {
        status: "success",
        message: "เพิ่มใบเสร็จเลขที่ " + (payload.receipt.no || "") + " เรียบร้อยแล้ว",
        receiptNo: payload.receipt.no,
      };
    });
  }

  if (action === "initSheet") {
    await initDb();
    return { status: "success", message: "จัดรูปแบบตารางสำเร็จ" };
  }

  return { status: "error", message: "Unknown action: " + action };
}

async function handleMail(payload) {
  if (!mailer) return { status: "error", message: "ยังไม่ได้ตั้งค่า SMTP_HOST" };
  if (!payload.to || !payload.subject) return { status: "error", message: "ต้องมี to และ subject" };
  await mailer.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: payload.toName ? `"${String(payload.toName).replace(/"/g, "")}" <${payload.to}>` : payload.to,
    subject: payload.subject,
    html: payload.html || undefined,
    text: payload.text || undefined,
  });
  return { status: "success", message: "ส่งอีเมลแล้ว" };
}

// ======================== CSV ========================

const CSV_HEADERS = [
  "ลำดับ", "เล่มที่", "เลขที่", "วันที่", "เวลา", "ชื่อผู้ชำระเงิน", "ประเภทผู้ชำระ",
  "สังกัด / หน่วยงาน (บรรทัด 1)", "ที่อยู่ / จังหวัด (บรรทัด 2)", "รายการชำระ", "โครงการอบรม",
  "จำนวนเงิน (บาท)", "วิธีการชำระเงิน", "ธนาคารต้นทาง (กรณีโอน)", "วันที่โอน", "เวลาโอน",
  "เข้าบัญชีมหาวิทยาลัย", "สถานะ", "เหตุผลที่ยกเลิก", "ผู้จัดทำใบเสร็จ", "ตำแหน่งผู้จัดทำ",
  "รหัสเจ้าหน้าที่", "วันที่สร้างรายการ", "รหัสอ้างอิงระบบ (ID)",
];

function receiptToRow(r, i) {
  const items = Array.isArray(r.items) ? r.items : [];
  return [
    i, r.bookNo, r.no, r.date, r.time,
    r.payerFullName || `${r.title || ""}${r.firstName || ""} ${r.lastName || ""}`.trim(),
    r.payerType || "บุคคลทั่วไป", r.detailLine1, r.detailLine2,
    items.map((x) => x.paymentItem).filter(Boolean).join(", ") || r.paymentItem || "ค่าลงทะเบียน",
    items.map((x) => x.projectName).filter(Boolean).join(" | ") || r.projectName || "",
    Number(r.totalAmount) || 0, r.paymentMethod || "เงินโอน", r.payerBank, r.transferDate, r.transferTime,
    r.universityBank, r.status || "ปกติ", r.cancelReason, r.issuerName, r.issuerPosition, r.issuerStaffCode,
    r.createdAt, r.id,
  ];
}

const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function exportCsv() {
  const receipts = (await getReceiptsFromDb(pool)).sort(
    (a, b) =>
      String(a.date || "").localeCompare(String(b.date || "")) ||
      String(a.bookNo || "").localeCompare(String(b.bookNo || "")) ||
      numOf(a.no) - numOf(b.no)
  );
  const lines = [CSV_HEADERS, ...receipts.map((r, i) => receiptToRow(r, i + 1))].map((row) => row.map(csvCell).join(","));
  return "﻿" + lines.join("\r\n"); // BOM ให้ Excel อ่านภาษาไทยได้
}

// ======================== HTTP ========================

function send(res, code, body, type = "application/json; charset=utf-8", extra = {}) {
  res.writeHead(code, {
    "Content-Type": type,
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    ...extra,
  });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (d) => {
      size += d.length;
      if (size > 50 * 1024 * 1024) { reject(new Error("payload too large")); req.destroy(); }
      else chunks.push(d);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (req.method === "OPTIONS") return send(res, 204, "");
      if (path === "/healthz") return send(res, 200, { ok: true });

      if (req.method === "GET") {
        const action = url.searchParams.get("action");
        if (action !== "ping") {
          const session = await auth.requireSession(pool, req);
          if (action === "me") return send(res, 200, { status: "success", user_id: session.user_id });
          auth.requireAdmin(session);
        }
        if (url.searchParams.get("action") === "exportCsv") {
          return send(res, 200, await exportCsv(), "text/csv; charset=utf-8", {
            "Content-Disposition": 'attachment; filename="receipts.csv"',
          });
        }
        return send(res, 200, await handleGet(url.searchParams));
      }

      if (req.method === "POST") {
        const raw = await readBody(req);
        let payload;
        try { payload = JSON.parse(raw); } catch { payload = Object.fromEntries(new URLSearchParams(raw)); }
        if (!payload || typeof payload !== "object") return send(res, 200, { status: "error", message: "No data payload received" });
        if (payload.action === "login") {
          const { code = 200, ...result } = await withLock((c) => auth.login(c, payload));
          return send(res, code, result);
        }
        const session = await auth.requireSession(pool, req);
        if (payload.action === "saveAppState") {
          // ตรวจเซสชันซ้ำหลังได้ lock เผื่อสิทธิ์เพิ่งเปลี่ยนระหว่างรอ
          const saveInfo = `user=${session.user_id} role=${session.role} bytes=${raw.length} books=${(payload.data && payload.data.books || []).length} receipts=${(payload.data && payload.data.receipts || []).length} ip=${req.headers["x-forwarded-for"] || req.socket.remoteAddress}`;
          try {
            const out = await withLock(async (c) => auth.saveAppState(c, await auth.requireSession(c, req), payload));
            console.log(`[save] สำเร็จ ${saveInfo}`);
            return send(res, 200, out);
          } catch (e) {
            console.warn(`[save] ไม่สำเร็จ status=${e.status || e.code || 500} ${saveInfo} err=${e.message}`);
            throw e;
          }
        }
        if (path.endsWith("/mail") || (!payload.action && payload.to && payload.subject)) {
          if (session.role !== "admin") {
            // ผู้ใช้ทั่วไปส่งได้เฉพาะแจ้งเตือนถึงตัวเอง
            const { data } = await auth.loadState(pool);
            const me = data.users.find((u) => u.user_id === session.user_id);
            if (!me || !me.email || payload.to !== me.email) {
              console.warn(`[mail] ปฏิเสธ 403 user=${session.user_id} role=${session.role} to=${payload.to} type=${payload.type || "-"} ip=${req.headers["x-forwarded-for"] || req.socket.remoteAddress}`);
              throw new auth.HttpError(403, "ส่งอีเมลได้เฉพาะที่อยู่ของตนเอง");
            }
          }
          // ไม่ log เนื้อหาอีเมล เพราะอาจมีรหัสผ่านชั่วคราว
          const mailInfo = `user=${session.user_id} role=${session.role} to=${payload.to} type=${payload.type || "-"} ip=${req.headers["x-forwarded-for"] || req.socket.remoteAddress}`;
          try {
            const result = await handleMail(payload);
            console.log(`[mail] ${result.status} ${mailInfo}${result.status === "error" ? " msg=" + result.message : ""}`);
            return send(res, 200, result);
          } catch (e) {
            console.error(`[mail] ส่งไม่สำเร็จ ${mailInfo} err=${e.message}`);
            throw e;
          }
        }
        auth.requireAdmin(session);
        return send(res, 200, await handlePost(payload));
      }

      send(res, 405, { status: "error", message: "Method not allowed" });
    } catch (err) {
      if (err instanceof auth.HttpError) return send(res, err.code, { status: "error", message: err.message });
      console.error(err);
      send(res, 200, { status: "error", message: String(err && err.message ? err.message : err) });
    }
  })
  .listen(PORT, async () => {
    for (let i = 0; i < 30; i++) {
      try { await initDb(); await withLock((c) => auth.absorbPlaintext(c)); break; } catch (e) { console.log("รอฐานข้อมูล...", e.message); await new Promise((r) => setTimeout(r, 3000)); }
    }
    console.log(`RMUTSB Receipt API listening on :${PORT}`);
  });
