# คู่มือติดตั้งระบบใบเสร็จ RMUTSB แบบ Self-host

> ติดตั้งแล้ว? ดูวิธีใช้งานประจำวันที่ [USER_GUIDE.md](USER_GUIDE.md) และคำสั่ง Docker แบบย่อที่ [DOCKER.md](DOCKER.md)

คู่มือนี้ติดตั้ง **Supabase** (ฐานข้อมูล + ล็อกอิน) และ **receipt-api** (ตัวแทน Google Apps Script) บนเซิร์ฟเวอร์ของหน่วยงานเอง ด้วย Docker Compose ชุดเดียว

```
เบราว์เซอร์
        │ HTTPS
        ▼
  Caddy :443  ── https://DOMAIN/gas*  ──►  receipt-api :8080 ─┐
        │                                                     │
        ├──── https://DOMAIN/rest/v1 ฯลฯ ──► API gateway ──► Supabase ─┴──► Postgres
        └──── https://DOMAIN/  ──►  หน้าเว็บใบเสร็จ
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
| โดเมน | เช่น `slip-regis.rmutsb.ac.th` ตั้ง DNS (A record) ชี้มาที่ IP ของเซิร์ฟเวอร์ |
| Firewall | เปิดพอร์ต **80** และ **443** จากภายนอก (Caddy ใช้ขอใบรับรอง SSL จาก Let's Encrypt) |
| SMTP (ไม่บังคับ) | ถ้าต้องการส่งอีเมลแจ้งเตือน เช่น SMTP ของมหาวิทยาลัย หรือ Gmail App Password |

> ถ้ามี Nginx Proxy Manager อยู่คนละเครื่อง DNS และพอร์ต 80/443 ให้ตั้งที่เครื่อง proxy แทน (ดูข้อ 2)

### ติดตั้ง Docker, Git, Node.js (Ubuntu)
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER      # จากนั้น logout/login ใหม่
sudo apt-get install -y git nodejs   # Ubuntu 22.04 ได้ Node 12 ซึ่งเก่าเกินไป ให้ติดตั้ง Node 18+ จาก nodesource
docker compose version              # ต้องเห็น v2.x
```

---

## 2. ติดตั้ง

```bash
git clone <URL ของ repo นี้> rmutsb-receipt-system
cd rmutsb-receipt-system/selfhost
chmod +x setup.sh
DOMAIN=slip-regis.rmutsb.ac.th ./setup.sh
```

สคริปต์จะทำให้อัตโนมัติ:
1. ดาวน์โหลดไฟล์ Docker ทางการของ Supabase มาไว้ที่ `selfhost/stack/`
2. สร้าง `stack/.env` พร้อมรหัสผ่านและ secret ใหม่แบบสุ่มทั้งหมด
3. สร้างหน้าเว็บใบเสร็จที่ชี้มาเซิร์ฟเวอร์นี้ แล้วเปิด Supabase + receipt-api + Caddy
4. สร้างตารางจาก `supabase/schema.sql`
5. แสดง URL และ key ที่ต้องใช้ต่อ — **จดเก็บไว้**

ครั้งแรกใช้เวลาประมาณ 5–15 นาที (ขึ้นกับความเร็วดาวน์โหลด image)

> ⚠️ `stack/.env` เก็บรหัสทั้งหมดของระบบ ห้าม commit ขึ้น Git (มี `.gitignore` กันไว้แล้ว) และควรสำรองไฟล์นี้ไว้ในที่ปลอดภัย

---

### ถ้ามี Nginx Proxy Manager อยู่คนละเครื่อง

ใช้คำสั่งนี้แทนคำสั่งติดตั้งด้านบน (ใช้กับเครื่องที่ติดตั้งแล้วได้ด้วย):
```bash
PROXY=1 DOMAIN=slip-regis.rmutsb.ac.th ./setup.sh
```
เครื่องนี้จะเปิด HTTP ที่พอร์ต **8090** ส่วนใบรับรอง HTTPS อยู่ที่ Nginx Proxy Manager DNS จึงต้องชี้ไปเครื่อง proxy และเปิดพอร์ต 80/443 ที่เครื่องนั้นแทน

**Proxy Hosts → Add**

| ช่อง | ค่า |
|---|---|
| Domain Names | `slip-regis.rmutsb.ac.th` |
| Scheme | `http` |
| Forward Hostname / IP | IP ภายในของเครื่องนี้ |
| Forward Port | `8090` |
| Websockets Support | เปิด (ไม่เปิด Realtime จะไม่ทำงาน) |
| Cache Assets | ปิด |
| SSL | Request a new SSL Certificate และเปิด Force SSL |

แท็บ **Advanced**:
```nginx
client_max_body_size 20m;
proxy_read_timeout 300s;
```

- พอร์ต 8090 เป็น HTTP ไม่เข้ารหัส ห้ามเปิดออกอินเทอร์เน็ต ถ้าเครื่องมี IP สาธารณะด้วย ให้เพิ่ม `BIND_ADDR=<IP ภายใน>` ใน `stack/.env` แล้วรัน `setup.sh` ซ้ำ (`ufw` กันพอร์ตที่ Docker เปิดไม่ได้)
- ถ้าจะจำกัดผู้ใช้ด้วย **Access List** ให้ใช้กฎ IP เท่านั้น การตั้ง username/password จะทำให้หน้าเว็บใบเสร็จเชื่อมต่อไม่ได้
- กลับไปให้เครื่องนี้ขอใบรับรองเอง: ลบบรรทัด `CADDY_SITE_ADDRESS`, `HTTP_PORT`, `HTTPS_PORT` ใน `stack/.env` แล้วรัน `setup.sh` ใหม่

---

## 3. ตรวจสอบว่าติดตั้งสำเร็จ

```bash
cd selfhost/stack
docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml ps
```
ทุกบริการควรมีสถานะ `running` / `healthy`

ทดสอบจากเครื่องใดก็ได้:
```bash
curl https://slip-regis.rmutsb.ac.th/gas?action=ping
# {"status":"success","message":"RMUTSB Receipt API (self-host) is online",...}
```

เปิด `https://slip-regis.rmutsb.ac.th` จะเห็นหน้าเว็บใบเสร็จ (ถ้าต้องย้ายข้อมูลเดิม ให้ทำข้อ 6 ก่อนเปิดหน้านี้)

Supabase Studio ไม่เปิดออกโดเมน ให้รันจากเครื่องของผู้ดูแล แล้วเปิด `http://localhost:9081`:
```bash
ssh -L 9081:127.0.0.1:8081 <user>@<IP เซิร์ฟเวอร์>
```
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
RECEIPT_ALLOWED_ORIGIN=https://slip-regis.rmutsb.ac.th
```
แล้วรัน:
```bash
docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml up -d
```

---

## 5. หน้าเว็บใบเสร็จ

หน้าเว็บที่ `https://slip-regis.rmutsb.ac.th` ตั้งค่าฐานข้อมูลไว้ให้แล้ว ไม่ต้องกรอก URL หรือ key ในแต่ละเครื่อง

เมื่อมีหน้าเว็บเวอร์ชันใหม่ ให้ `git pull` แล้วรัน `setup.sh` ด้วยคำสั่งเดิมจากข้อ 2

อีเมลแจ้งเตือน: ในหน้า **✉️ การแจ้งเตือน** ใส่ Webhook URL = `https://slip-regis.rmutsb.ac.th/gas/mail`

> เมื่อใช้ Supabase self-host หน้าเว็บจะไม่สลับไป Supabase Cloud หรือ Google Sheet เดิมเมื่อเซิร์ฟเวอร์ล่ม แต่จะเข้าโหมดในเครื่อง **ให้หยุดออกใบเสร็จจนกว่าจะเชื่อมต่อได้** เพื่อไม่ให้เลขซ้ำ

**เลิกใช้ลิงก์ GitHub Pages เดิม** เพราะยังต่อกับ Supabase Cloud ถ้าใช้พร้อมกัน ข้อมูลจะแยกสองที่และเลขใบเสร็จซ้ำ

---

## 6. ย้ายข้อมูลเดิม

### จาก Google Sheet (Apps Script เดิม)
1. เปิดระบบขณะยังเชื่อม Apps Script เดิม → **Export Backup** เป็นไฟล์ `.json`
2. จดจำนวนใบเสร็จทั้งหมดไว้
3. เข้าเว็บใหม่ด้วย `Admin` และค่า `INITIAL_ADMIN_PASSWORD` ใน `stack/.env` แล้วตั้งรหัสใหม่
4. **Import Backup** ไฟล์เดิม → ระบบจะบันทึกลงเซิร์ฟเวอร์ใหม่ (รหัสผ่านในไฟล์จะไม่ถูกนำเข้า)
5. เทียบจำนวนใบเสร็จ
6. ตั้งรหัสผ่านให้ผู้ใช้แต่ละคนที่หน้า **จัดการผู้ใช้งาน**

### จาก Supabase Cloud
ทำหลังรัน `setup.sh` และ**ก่อนเปิดหน้าเว็บใหม่ครั้งแรก**
1. ให้ทุกคนหยุดใช้และปิดหน้าเว็บเดิม
2. รันในโฟลเดอร์ `selfhost` บนเซิร์ฟเวอร์:
   ```bash
   set -o pipefail
   node export-cloud.js      # อ่านอย่างเดียว และแสดงจำนวนใบเสร็จ
   node import-export.js rmutsb_supabase_full_export_<วันเวลา>.json --keep-email \
     | docker compose -p supabase exec -T db psql -U postgres -v ON_ERROR_STOP=1
   ```
   ต้องลงท้ายด้วย `COMMIT`
3. ผู้ใช้ทุกคนต้องตั้งรหัสผ่านใหม่ตอนล็อกอินครั้งแรก **ก่อนเปิดให้เครื่องอื่นเข้าถึง** ให้สุ่มรหัสชั่วคราวให้ทุกบัญชี เพราะรหัสเริ่มต้นเดิมเคยอยู่ใน repo ใครที่รู้อาจชิงตั้งรหัสใหม่ก่อนเจ้าของบัญชี:
   ```bash
   docker exec rmutsb-receipt-api node reset-password.js --all
   ```
   แจ้งรหัสให้แต่ละคนเป็นการส่วนตัว
4. เปิดหน้าเว็บใหม่ เทียบจำนวนใบเสร็จและเลขล่าสุดกับระบบเดิม
5. เปลี่ยน Webhook อีเมลเป็นที่อยู่ใหม่ (ข้อ 5) แล้วลบไฟล์ export เพราะมีรหัสผ่านและข้อมูลส่วนบุคคล

ถ้าขึ้น `duplicate key` แปลว่ามีคนเปิดหน้าเว็บใหม่ไปแล้ว ไม่มีข้อมูลถูกนำเข้า **ถ้าแน่ใจว่ายังไม่มีใบเสร็จจริงในระบบใหม่** ให้ปิดหน้าเว็บทุกเครื่อง ล้างข้อมูล แล้วนำเข้าใหม่:
```bash
docker compose -p supabase exec -T db psql -U postgres -c "truncate public.app_state, public.profiles, gas.credentials"
```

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
| แก้หน้าเว็บแล้วยังเป็นแบบเดิม | ยังไม่ได้รัน `setup.sh` ซ้ำบนเซิร์ฟเวอร์ |
| ใส่ URL Supabase แล้วกลับเป็นค่าเดิม | หน้าเว็บยังเป็นเวอร์ชันเก่า ให้ deploy ล่าสุดแล้วกด Ctrl+F5 หรือ URL ไม่ได้ขึ้นต้นด้วย `https://` |
| `Lock Timeout` ตอนออกใบเสร็จ | มีคำขออื่นทำงานนานเกิน 30 วินาที ลองใหม่ ถ้าเกิดบ่อยดู log ของ receipt-api |
| ลืมรหัสผ่าน Admin | `docker exec rmutsb-receipt-api node reset-password.js Admin` |
| ขึ้นว่ามีเครื่องอื่นบันทึกก่อนหน้า หรือเลขถูกออกไปแล้ว | สองเครื่องบันทึกพร้อมกัน ระบบโหลดข้อมูลล่าสุดให้แล้ว กดบันทึกอีกครั้ง |
| อีเมลไม่ส่ง | ตรวจ `SMTP_*` ใน `.env` และดู log ของ receipt-api ถ้าใช้ Gmail ต้องใช้ App Password |
| `receipt-api` รีสตาร์ทวนซ้ำ | ฐานข้อมูลยังไม่พร้อม หรือ `POSTGRES_PASSWORD` ใน `.env` ถูกแก้หลังติดตั้ง |

---

## ข้อควรระวังด้านความปลอดภัย

- การล็อกอินและการบันทึกทั้งหมดตรวจสิทธิ์ที่ `receipt-api` ส่วน `ANON_KEY` ในหน้าเว็บอ่านหรือเขียนข้อมูลไม่ได้ (ดู `supabase/secure.sql`)
- ผู้ที่ล็อกอินแล้วทุกคนยังอ่านใบเสร็จและรายชื่อผู้ใช้ได้ทั้งหมด จึงควรจำกัดให้เข้าได้เฉพาะเครือข่ายมหาวิทยาลัย/VPN
- ห้ามรัน `supabase/schema.sql` เดี่ยว ๆ บนเซิร์ฟเวอร์นี้ เพราะจะเปิดตารางเป็นสาธารณะ ให้รันผ่าน `setup.sh` ซึ่งรัน `secure.sql` ต่อให้
- Supabase Studio เปิดเฉพาะ `127.0.0.1:8081` ในเซิร์ฟเวอร์ อย่าเปลี่ยนให้เปิดออกภายนอก
- ติดตั้งใหม่: ล็อกอินด้วย `Admin` และค่า `INITIAL_ADMIN_PASSWORD` ใน `stack/.env` ระบบจะบังคับให้ตั้งรหัสใหม่
