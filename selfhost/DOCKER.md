# คู่มือรันระบบใบเสร็จด้วย Docker

สำหรับผู้ดูแลเซิร์ฟเวอร์ รวมคำสั่งรัน อัปเดต และตรวจปัญหาของคอนเทนเนอร์
รายละเอียดการติดตั้งจริงอยู่ใน [INSTALL.md](INSTALL.md) ส่วนการสำรองและกู้คืนข้อมูลอยู่ใน [USER_GUIDE.md](USER_GUIDE.md)

ทุกคำสั่งให้รันจากโฟลเดอร์ `selfhost` ยกเว้นที่ระบุไว้ ต้องมี Docker Compose v2, Git และ Node.js 18 ขึ้นไป

## 1. เลือกวิธีรัน

| แบบ | คำสั่ง | เปิดเว็บที่ | พอร์ตที่ต้องว่าง |
|---|---|---|---|
| ทดลองบนเครื่องตัวเอง | `DOMAIN=localhost bash setup.sh` | `http://localhost:8080` | 80, 443, 8080, 8081 |
| เซิร์ฟเวอร์จริง หลัง Nginx Proxy Manager | `PROXY=1 DOMAIN=slip-regis.rmutsb.ac.th bash setup.sh` | `https://slip-regis.rmutsb.ac.th` | 8090, 8443, 8081 |
| เซิร์ฟเวอร์จริง ไม่มี proxy | `DOMAIN=slip-regis.rmutsb.ac.th bash setup.sh` | `https://slip-regis.rmutsb.ac.th` | 80, 443, 8081 |

ตรวจว่าพอร์ตว่าง (ไม่มีผลลัพธ์แปลว่าว่าง):
```bash
ss -tln | grep -E ':(80|443|8080|8081|8090|8443)\s'
```

ครั้งแรกใช้เวลาประมาณ 5–15 นาที สคริปต์จะสร้างโฟลเดอร์ `stack/` ซึ่งมีรหัสผ่านของระบบใน `stack/.env` ห้าม commit

> แบบหลัง proxy: พอร์ต 8090 เป็น HTTP ไม่เข้ารหัส ให้ firewall ของเครือข่ายอนุญาตเฉพาะ IP ของเครื่อง proxy (`ufw` กันพอร์ตที่ Docker เปิดไม่ได้)

## 2. ล็อกอินครั้งแรก

- **ยังไม่มีข้อมูล:** ใช้ `Admin` กับรหัสจากคำสั่งนี้ แล้วระบบจะให้ตั้งรหัสใหม่
  ```bash
  grep '^INITIAL_ADMIN_PASSWORD=' stack/.env
  ```
- **มีข้อมูลจากระบบเดิม:** นำเข้าตาม INSTALL.md ข้อ 6 ก่อนล็อกอิน แล้วสุ่มรหัสชั่วคราวให้ทุกบัญชีก่อนเปิดให้เครื่องอื่นเข้าถึง
  ```bash
  docker exec rmutsb-receipt-api node reset-password.js --all
  ```

## 3. เปิด ปิด และดูสถานะ

| งาน | คำสั่ง |
|---|---|
| ดูสถานะ | `docker compose -p supabase ps` |
| เปิด | `docker compose -p supabase start` |
| ปิด (ข้อมูลยังอยู่) | `docker compose -p supabase stop` |
| รีสตาร์ททั้งหมด | `docker compose -p supabase restart` |
| รีสตาร์ทตัวเดียว | `docker restart rmutsb-receipt-api` |

ทดสอบว่าระบบตอบ (เปลี่ยนที่อยู่ให้ตรงกับแบบที่ใช้):
```bash
curl http://localhost/gas?action=ping                         # ทดลองบนเครื่องตัวเอง
curl http://127.0.0.1:8090/gas?action=ping                    # หลัง proxy ทดสอบในเซิร์ฟเวอร์
curl https://slip-regis.rmutsb.ac.th/gas?action=ping          # ผ่านโดเมนจริง
```
ต้องได้ `"status":"success"`

## 4. คอนเทนเนอร์ที่ควรรู้จัก

| คอนเทนเนอร์ | หน้าที่ | ดู log เมื่อ |
|---|---|---|
| `rmutsb-caddy` | หน้าเว็บ และส่งต่อคำขอ | เปิดเว็บไม่ได้ |
| `rmutsb-receipt-api` | ล็อกอิน บันทึกข้อมูล ส่งอีเมล | ล็อกอินหรือบันทึกไม่ได้ อีเมลไม่ส่ง |
| `supabase-db` | ฐานข้อมูล Postgres | ระบบไม่ขึ้นทั้งชุด |
| `supabase-envoy`, `supabase-rest` | ทางผ่านและ API สำหรับอ่านข้อมูล | ล็อกอินได้แต่โหลดข้อมูลไม่ได้ |
| `realtime-dev.supabase-realtime` | แจ้งการเปลี่ยนแปลงทันที | ป้ายบนเว็บไม่ขึ้นคำว่า WebSocket |

```bash
docker logs --tail 50 rmutsb-receipt-api
docker logs -f rmutsb-receipt-api          # ดูต่อเนื่อง กด Ctrl+C เพื่อออก
```

## 5. อัปเดต

**หน้าเว็บ, `receipt-api` หรือโครงสร้างตาราง:** สำรองข้อมูลก่อน แล้ว
```bash
git pull
```
จากนั้นรันคำสั่งเดิมจากข้อ 1 ซ้ำ ข้อมูลและรหัสใน `stack/.env` ยังอยู่ แต่ไฟล์ที่แก้เองใน `stack/` เช่น `Caddyfile` จะถูกเขียนทับ ให้แก้ที่ต้นฉบับใน `selfhost/` แทน

**แก้ค่าใน `stack/.env`** เช่น SMTP: `restart` ไม่อ่านค่าใหม่ ต้องสร้างคอนเทนเนอร์ใหม่
```bash
cd stack
docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml up -d
```
ชุดทดลองต้องเพิ่ม `-f docker-compose.local.yml` ก่อนคำว่า `up` เสมอ ถ้าขาดไป ฐานข้อมูลจะไปใช้ที่เก็บคนละแห่งและดูเหมือนข้อมูลหาย

## 6. ข้อมูลอยู่ที่ไหน

| แบบ | ที่เก็บฐานข้อมูล |
|---|---|
| ทดลอง | Docker volume `supabase_db-data` |
| เซิร์ฟเวอร์จริง | โฟลเดอร์ `stack/volumes/db/data` |

> ⛔ **ห้ามใช้ `docker compose down -v`, `docker volume prune` หรือลบโฟลเดอร์ `stack/`** บนเครื่องที่มีข้อมูลจริง

**เปลี่ยนจากชุดทดลองเป็นใช้จริงบนเครื่องเดียวกัน:** ใช้ `stack/` เดิมไม่ได้ เพราะ `.env` ตั้งเป็น `localhost` ไว้ ให้ปิดชุดเดิมแล้วย้ายโฟลเดอร์ออก
```bash
docker compose -p supabase down
mv stack stack-trial
```
จากนั้นรันแบบเซิร์ฟเวอร์จริงตามข้อ 1 ระบบใหม่จะเริ่มจากฐานข้อมูลว่าง ต้องนำเข้าข้อมูลล่าสุดเอง `stack-trial/` มีรหัสของชุดเดิม ห้าม commit และลบได้เมื่อไม่ใช้แล้ว

## 7. แก้ปัญหา

| อาการ | วิธีแก้ |
|---|---|
| `port is already allocated` หรือ `address already in use` | มีโปรแกรมอื่นใช้พอร์ตอยู่ ดูด้วย `sudo ss -tlnp` แบบหลัง proxy เปลี่ยนพอร์ตได้ด้วย `PROXY_PORT=8091` ส่วนแบบทดลองต้องใช้พอร์ต 80 |
| `permission denied` ที่ `docker.sock` | `sudo usermod -aG docker $USER` แล้ว logout/login ใหม่ |
| `./setup.sh: Permission denied` | รันด้วย `bash setup.sh` |
| `receipt-api` รีสตาร์ทวนซ้ำ | ดู log ถ้าขึ้นว่าต้องตั้ง `JWT_SECRET` ให้รัน `setup.sh` ซ้ำ |
| ลืมรหัส Admin | `docker exec rmutsb-receipt-api node reset-password.js Admin` |
| แก้ `index.html` แล้วเว็บไม่เปลี่ยน | รัน `setup.sh` ซ้ำ แล้วกด Ctrl+F5 |
