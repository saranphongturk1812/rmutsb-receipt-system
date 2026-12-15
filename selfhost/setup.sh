#!/usr/bin/env bash
# ติดตั้ง Supabase self-host สำหรับระบบใบเสร็จ RMUTSB
# ใช้จริง:              DOMAIN=db.example.ac.th ./setup.sh
# ทดลองบนเครื่องตัวเอง:  DOMAIN=localhost ./setup.sh
# หลัง reverse proxy:    PROXY=1 DOMAIN=db.example.ac.th ./setup.sh
#   (เปิด HTTP พอร์ต 8090 ให้ proxy ส่งเข้ามา เปลี่ยนได้ด้วย PROXY_PORT)
set -euo pipefail

DOMAIN="${DOMAIN:?กรุณาระบุ DOMAIN เช่น DOMAIN=db.example.ac.th ./setup.sh}"
HERE="$(cd "$(dirname "$0")" && pwd)"
STACK="$HERE/stack"
if [ "$DOMAIN" = localhost ]; then LOCAL=1; BASE_URL=http://localhost; WEB_URL=http://localhost:8080; else LOCAL=; BASE_URL="https://$DOMAIN"; WEB_URL="$BASE_URL"; fi

command -v docker >/dev/null || { echo "ต้องติดตั้ง Docker ก่อน"; exit 1; }
command -v node   >/dev/null || { echo "ต้องติดตั้ง Node.js ก่อน (ใช้สร้าง key)"; exit 1; }

# 1) ดึงไฟล์ docker ทางการของ Supabase
if [ ! -d "$STACK" ]; then
  tmp="$(mktemp -d)"
  git clone -c core.autocrlf=false --depth 1 --filter=blob:none --sparse https://github.com/supabase/supabase "$tmp/supabase"
  git -C "$tmp/supabase" sparse-checkout set docker
  cp -r "$tmp/supabase/docker" "$STACK"
  rm -rf "$tmp"
fi

cd "$STACK"

# 2) สร้าง .env พร้อม secret ใหม่ (ครั้งแรกเท่านั้น)
set_env() {  # แทนค่าถ้ามีตัวแปรนั้น ไม่งั้นเพิ่มท้ายไฟล์
  if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi
}
if [ ! -f .env ]; then
  cp .env.example .env
  while IFS='=' read -r k v; do set_env "$k" "$v"; done < <(node "$HERE/gen-keys.js")
  set_env DASHBOARD_USERNAME admin
  set_env SITE_URL "$BASE_URL"
  set_env API_EXTERNAL_URL "$BASE_URL/auth/v1"
  set_env SUPABASE_PUBLIC_URL "$BASE_URL"
  set_env ENABLE_EMAIL_AUTOCONFIRM true   # ไม่มี SMTP จึงยืนยันอีเมลอัตโนมัติ
  set_env DOMAIN "$DOMAIN"
  if [ -n "$LOCAL" ]; then set_env BIND_ADDR 127.0.0.1; fi
  chmod 600 .env
  echo ">> สร้าง .env แล้ว (เก็บไฟล์นี้ให้ดี ห้าม commit)"
fi

# ล็อกอินผ่าน receipt-api เท่านั้น ไม่ใช้การสมัครสมาชิกของ Supabase Auth
set_env DISABLE_SIGNUP true
grep -q '^INITIAL_ADMIN_PASSWORD=' .env || set_env INITIAL_ADMIN_PASSWORD "$(node -p 'crypto.randomBytes(9).toString("base64url")')"

# โหมดหลัง reverse proxy: บันทึกลง .env เพื่อให้รันซ้ำหรือสั่ง docker compose เองแล้วยังอยู่โหมดเดิม
if [ "${PROXY:-}" = 1 ]; then
  set_env CADDY_SITE_ADDRESS :80
  set_env HTTP_PORT "${PROXY_PORT:-8090}"
  set_env HTTPS_PORT 8443   # Caddy ไม่ใช้ HTTPS ในโหมดนี้ เลี่ยงการยึดพอร์ต 443
fi

# 3) เพิ่ม Caddy + หน้าเว็บใบเสร็จ + receipt-api (แทน Google Apps Script)
cp "$HERE/Caddyfile" "$STACK/Caddyfile"
cp "$HERE/docker-compose.rmutsb.yml" "$STACK/docker-compose.rmutsb.yml"
rm -rf "$STACK/receipt-api" && cp -r "$HERE/receipt-api" "$STACK/receipt-api"
DC="docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml"
ANON_KEY_VALUE=$(grep '^ANON_KEY=' .env | cut -d= -f2-)
node "$HERE/build-web.js" "$HERE/.." "$STACK/web" "$ANON_KEY_VALUE" "$BASE_URL" "$WEB_URL"
if [ -n "$LOCAL" ]; then
  cp "$HERE/Caddyfile.local" "$STACK/Caddyfile"
  cp "$HERE/docker-compose.local.yml" "$STACK/docker-compose.local.yml"
  DC="$DC -f docker-compose.local.yml"
fi

# 4) เปิดระบบ
$DC pull --ignore-buildable
$DC up -d --build
$DC restart caddy   # ให้ใช้ Caddyfile ล่าสุดเมื่อรันซ้ำ

# 5) รอฐานข้อมูลพร้อม แล้วสร้างตารางของระบบใบเสร็จ
echo ">> รอฐานข้อมูล..."
until docker compose exec -T db pg_isready -U postgres >/dev/null 2>&1; do sleep 3; done
sleep 10  # ให้ init script ของ Supabase ทำงานเสร็จ
# transaction เดียวกัน เพื่อไม่ให้มีช่วงที่ตารางเปิดสาธารณะเมื่อรันซ้ำ
cat "$HERE/../supabase/schema.sql" "$HERE/../supabase/secure.sql" | docker compose exec -T db psql -1 -U postgres -d postgres -v ON_ERROR_STOP=1
$DC restart receipt-api   # ย้ายรหัสผ่านแบบข้อความธรรมดาที่ค้างอยู่เป็น hash

echo
echo "================= เสร็จแล้ว ================="
echo "หน้าเว็บใบเสร็จ: $WEB_URL  (ตั้งค่าฐานข้อมูลไว้ให้แล้ว)"
if grep -q '^CADDY_SITE_ADDRESS=:80' .env; then
  echo "Reverse proxy: ส่ง HTTP มาที่พอร์ต $(grep '^HTTP_PORT=' .env | cut -d= -f2-) ของเครื่องนี้ และเปิด Websockets"
fi
echo "ล็อกอินครั้งแรก (ถ้ายังไม่มีข้อมูล): Admin / ค่า INITIAL_ADMIN_PASSWORD ใน stack/.env"
echo "Supabase URL : $BASE_URL"
if [ -n "$LOCAL" ]; then STUDIO="$BASE_URL"; else STUDIO="http://localhost:9081 หลังรัน ssh -L 9081:127.0.0.1:8081 <user>@<IP เครื่องนี้>"; fi
echo "Studio       : $STUDIO  (user: admin / รหัสอยู่ใน DASHBOARD_PASSWORD ใน stack/.env)"
echo "Anon key     : $ANON_KEY_VALUE"
echo "Apps Script  : $BASE_URL/gas        (ใส่แทน URL Google Apps Script)"
echo "Email hook   : $BASE_URL/gas/mail   (ต้องตั้ง SMTP_* ใน stack/.env แล้ว restart receipt-api)"
echo "Export CSV   : $BASE_URL/gas?action=exportCsv"
