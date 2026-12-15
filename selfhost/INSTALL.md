# คู่มือติดตั้งระบบใบเสร็จ RMUTSB แบบ Self-host

> ติดตั้งแล้ว? ดูวิธีใช้งานประจำวันที่ [USER_GUIDE.md](USER_GUIDE.md)

คู่มือนี้ติดตั้ง **Supabase** (ฐานข้อมูล + ล็อกอิน) และ **receipt-api** (ตัวแทน Google Apps Script) บนเซิร์ฟเวอร์ของหน่วยงานเอง ด้วย Docker Compose ชุดเดียว

```
เบราว์เซอร์ (หน้าเว็บใบเสร็จบน GitHub Pages)
        │ HTTPS
        ▼
  Caddy :443  ── https://DOMAIN/gas*  ──►  receipt-api :8080 ─┐
        │                                                     │
        └──── https://DOMAIN/*  ──►  API gateway ──► Supabase ───────┴──► Postgres
```

---

## ทดลองบนเครื่องตัวเองก่อน (ไม่แตะข้อมูลจริง)

เปิด Docker Desktop แล้วรันใน Git Bash:
```bash
cd selfhost
DOMAIN=localhost bash ./setup.sh
```
- หน้าเว็บทดลอง: `http://localhost:8080` (สำเนาที่ชี้มาเครื่องนี้เท่านั้น)
- Studio: `http://localhost`
- แก้ `index.html` แล้วให้รันคำสั่งเดิมซ้ำ เพื่ออัปเดตหน้าเว็บทดลอง
- ปิด: `docker compose -p supabase stop`  เปิดอีกครั้ง: `docker compose -p supabase start`
- `stack/` ที่สร้างแบบ localhost ใช้กับเซิร์ฟเวอร์จริงไม่ได้ ให้ติดตั้งใหม่บนเซิร์ฟเวอร์

---

## 1. สิ่งที่ต้องเตรียม

| รายการ | ข้อกำหนด |
|---|---|
| เซิร์ฟเวอร์ | Linux (แนะนำ Ubuntu 22.04/24.04) CPU 2 คอร์ขึ้นไป RAM 4 GB ขึ้นไป ดิสก์ 40 GB ขึ้นไป |
| ซอฟต์แวร์ | Docker Engine + Docker Compose v2, Git, Node.js 18 ขึ้นไป |
| โดเมน | เช่น `db.rmutsb.ac.th` ตั้ง DNS (A record) ชี้มาที่ IP ของเซิร์ฟเวอร์ |
| Firewall | เปิดพอร์ต **80** และ **443** จากภายนอก (Caddy ใช้ขอใบรับรอง SSL จาก Let's Encrypt) |
| SMTP (ไม่บังคับ) | ถ้าต้องการส่งอีเมลแจ้งเตือน เช่น SMTP ของมหาวิทยาลัย หรือ Gmail App Password |

> โดเมนต้องเข้าถึงได้จากอินเทอร์เน็ต เพราะหน้าเว็บอยู่บน GitHub Pages (HTTPS) และ Let's Encrypt ต้องตรวจสอบโดเมน

### ติดตั้ง Docker, Git, Node.js (Ubuntu)
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER      # จากนั้น logout/login ใหม่
sudo apt-get install -y git nodejs
docker compose version              # ต้องเห็น v2.x
```

---

## 2. ติดตั้ง

```bash
git clone <URL ของ repo นี้> rmutsb-receipt-system
cd rmutsb-receipt-system/selfhost
chmod +x setup.sh
DOMAIN=db.rmutsb.ac.th ./setup.sh
```

สคริปต์จะทำให้อัตโนมัติ:
1. ดาวน์โหลดไฟล์ Docker ทางการของ Supabase มาไว้ที่ `selfhost/stack/`
2. สร้าง `stack/.env` พร้อมรหัสผ่านและ secret ใหม่แบบสุ่มทั้งหมด
3. build และเปิด Supabase + receipt-api + Caddy
4. สร้างตารางจาก `supabase/schema.sql`
5. แสดง URL และ key ที่ต้องใช้ต่อ — **จดเก็บไว้**

ครั้งแรกใช้เวลาประมาณ 5–15 นาที (ขึ้นกับความเร็วดาวน์โหลด image)

> ⚠️ `stack/.env` เก็บรหัสทั้งหมดของระบบ ห้าม commit ขึ้น Git (มี `.gitignore` กันไว้แล้ว) และควรสำรองไฟล์นี้ไว้ในที่ปลอดภัย

---

## 3. ตรวจสอบว่าติดตั้งสำเร็จ

```bash
cd selfhost/stack
docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml ps
```
ทุกบริการควรมีสถานะ `running` / `healthy`

ทดสอบจากเครื่องใดก็ได้:
```bash
curl https://db.rmutsb.ac.th/gas?action=ping
# {"status":"success","message":"RMUTSB Receipt API (self-host) is online",...}
```

เปิด `https://db.rmutsb.ac.th` ในเบราว์เซอร์จะเห็นหน้า Supabase Studio
- ผู้ใช้: `admin`
- รหัสผ่าน: ค่า `DASHBOARD_PASSWORD` ใน `stack/.env`

---

## 4. ตั้งค่าส่งอีเมล (ถ้าต้องการ)

แก้ `stack/.env`:
```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=receipt@rmutsb.ac.th
SMTP_PASS=<รหัสผ่าน หรือ App Password>
SMTP_ADMIN_EMAIL=receipt@rmutsb.ac.th
SMTP_SENDER_NAME=ระบบใบเสร็จ RMUTSB
RECEIPT_ALLOWED_ORIGIN=https://<ชื่อ GitHub Pages ของระบบ>
```
แล้วรัน:
```bash
docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml up -d
```

---

## 5. เชื่อมหน้าเว็บใบเสร็จเข้ากับเซิร์ฟเวอร์

ล็อกอินด้วยบัญชี Admin แล้วเปิดหน้าตั้งค่าฐานข้อมูล เลือก **อย่างใดอย่างหนึ่ง** และให้ทุกเครื่องใช้แบบเดียวกัน

| โหมด | ช่องที่ต้องกรอก |
|---|---|
| **Supabase** | Supabase URL = `https://db.rmutsb.ac.th`  /  Anon Key = ค่า `ANON_KEY` ใน `stack/.env` |
| **Google Apps Script (self-host)** | Apps Script URL = `https://db.rmutsb.ac.th/gas` |

อีเมลแจ้งเตือน: ในหน้า **✉️ การแจ้งเตือน** ใส่ Webhook URL = `https://db.rmutsb.ac.th/gas/mail`

> เมื่อใช้ Supabase self-host หน้าเว็บจะไม่สลับไป Supabase Cloud หรือ Google Sheet เดิมเมื่อเซิร์ฟเวอร์ล่ม แต่จะเข้าโหมดในเครื่อง **ให้หยุดออกใบเสร็จจนกว่าจะเชื่อมต่อได้** เพื่อไม่ให้เลขซ้ำ

เมื่อเปลี่ยนแล้ว เครื่องที่เคยใช้งานมาก่อนต้องตรวจหน้าตั้งค่าอีกครั้ง เพราะค่าเดิมจำไว้ในเบราว์เซอร์ (localStorage) ของแต่ละเครื่อง

---

## 6. ย้ายข้อมูลเดิม

### จาก Google Sheet (Apps Script เดิม)
1. เปิดระบบขณะยังเชื่อม Apps Script เดิม → **Export Backup** เป็นไฟล์ `.json`
2. จดจำนวนใบเสร็จทั้งหมดไว้
3. เปลี่ยน Apps Script URL เป็น `https://db.rmutsb.ac.th/gas`
4. **Import Backup** ไฟล์เดิม → ระบบจะบันทึกลงเซิร์ฟเวอร์ใหม่
5. เทียบจำนวนใบเสร็จ หรือดาวน์โหลด `https://db.rmutsb.ac.th/gas?action=exportCsv` มาตรวจใน Excel

### จาก Supabase Cloud
```bash
# ดึงข้อมูลจาก Cloud (connection string ดูได้ที่ Supabase Dashboard > Connect)
pg_dump "<CLOUD_CONNECTION_STRING>" --data-only --schema=public > cloud-data.sql
# นำเข้าเซิร์ฟเวอร์ใหม่
docker compose exec -T db psql -U postgres -d postgres < cloud-data.sql
```
บัญชีผู้ใช้ที่ล็อกอินผ่าน Supabase Auth อยู่ใน schema `auth` — ถ้าย้ายไม่ครบ ให้สร้างผู้ใช้ใหม่ในหน้า **👥 จัดการผู้ใช้งาน**

---

## 7. สำรองข้อมูล

สร้างไฟล์ `/opt/rmutsb-backup.sh`:
```bash
#!/usr/bin/env bash
set -e
cd /path/to/rmutsb-receipt-system/selfhost/stack
mkdir -p /var/backups/rmutsb
docker compose exec -T db pg_dump -U postgres -d postgres -Fc \
  -t public.app_state -t public.profiles -t 'gas.*' \
  > /var/backups/rmutsb/rmutsb-$(date +%F).dump
find /var/backups/rmutsb -name '*.dump' -mtime +30 -delete   # เก็บ 30 วัน
```
ตั้งให้รันทุกวันเวลา 02:00:
```bash
chmod +x /opt/rmutsb-backup.sh
( crontab -l 2>/dev/null; echo "0 2 * * * /opt/rmutsb-backup.sh" ) | crontab -
```
ควรคัดลอกไฟล์สำรองไปเก็บนอกเซิร์ฟเวอร์ด้วย (NAS หรือ cloud storage)

**กู้คืน:** ทำตาม [USER_GUIDE.md](USER_GUIDE.md) ข้อ 7

---

## 8. งานดูแลประจำ

| งาน | คำสั่ง (รันใน `selfhost/stack`) |
|---|---|
| ดู log | `docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml logs -f receipt-api` |
| รีสตาร์ท | `docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml restart` |
| หยุดระบบ | `docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml down` (ข้อมูลยังอยู่) |
| อัปเดต receipt-api | แก้โค้ดใน `selfhost/receipt-api/` แล้วรัน `./setup.sh` ซ้ำ (ไม่สร้าง `.env` ใหม่) |
| อัปเดต Supabase | สำรองข้อมูลก่อน → `docker compose ... pull` → `docker compose ... up -d` |

> ห้ามรัน `docker compose down -v` — `-v` จะลบ volume ข้อมูลทั้งหมด

---

## 9. แก้ปัญหาที่พบบ่อย

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| เปิดโดเมนไม่ได้ / SSL error | DNS ยังไม่ชี้มาเครื่องนี้ หรือพอร์ต 80/443 ถูกปิด ดู `docker compose ... logs caddy` |
| หน้าเว็บบอกเชื่อมต่อไม่ได้ แต่ `curl` ได้ | ค่า `RECEIPT_ALLOWED_ORIGIN` ไม่ตรงกับโดเมนหน้าเว็บ (ต้องมี `https://` และไม่มี `/` ท้าย) |
| ใส่ URL Supabase แล้วกลับเป็นค่าเดิม | หน้าเว็บยังเป็นเวอร์ชันเก่า ให้ deploy ล่าสุดแล้วกด Ctrl+F5 หรือ URL ไม่ได้ขึ้นต้นด้วย `https://` |
| `Lock Timeout` ตอนออกใบเสร็จ | มีคำขออื่นทำงานนานเกิน 30 วินาที ลองใหม่ ถ้าเกิดบ่อยดู log ของ receipt-api |
| อีเมลไม่ส่ง | ตรวจ `SMTP_*` ใน `.env` และดู log ของ receipt-api ถ้าใช้ Gmail ต้องใช้ App Password |
| `receipt-api` รีสตาร์ทวนซ้ำ | ฐานข้อมูลยังไม่พร้อม หรือ `POSTGRES_PASSWORD` ใน `.env` ถูกแก้หลังติดตั้ง |

---

## ข้อควรระวังด้านความปลอดภัย

- `https://DOMAIN/gas` **ไม่มีการตรวจสอบสิทธิ์** ใครที่รู้ URL สามารถอ่าน/เขียนข้อมูลใบเสร็จได้ (เหมือน Apps Script ที่ตั้งเป็น "Anyone") อย่าเผยแพร่ URL นี้
- Supabase Studio เปิดอยู่ที่โดเมนเดียวกัน ป้องกันด้วย `DASHBOARD_PASSWORD` เท่านั้น ควรจำกัด IP ที่เข้าถึงได้
- เปลี่ยนรหัสผ่าน Admin เริ่มต้นของระบบใบเสร็จ (`Admin` / `admin1234`) ทันทีหลังติดตั้ง
