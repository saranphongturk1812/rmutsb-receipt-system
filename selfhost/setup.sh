#!/usr/bin/env bash
# ติดตั้ง Supabase self-host สำหรับระบบใบเสร็จ RMUTSB
# ใช้: DOMAIN=db.example.ac.th ./setup.sh
set -euo pipefail

DOMAIN="${DOMAIN:?กรุณาระบุ DOMAIN เช่น DOMAIN=db.example.ac.th ./setup.sh}"
HERE="$(cd "$(dirname "$0")" && pwd)"
STACK="$HERE/stack"

command -v docker >/dev/null || { echo "ต้องติดตั้ง Docker ก่อน"; exit 1; }
command -v node   >/dev/null || { echo "ต้องติดตั้ง Node.js ก่อน (ใช้สร้าง key)"; exit 1; }

# 1) ดึงไฟล์ docker ทางการของ Supabase
if [ ! -d "$STACK" ]; then
  tmp="$(mktemp -d)"
  git clone --depth 1 --filter=blob:none --sparse https://github.com/supabase/supabase "$tmp/supabase"
  git -C "$tmp/supabase" sparse-checkout set docker
  cp -r "$tmp/supabase/docker" "$STACK"
  rm -rf "$tmp"
fi

cd "$STACK"

# 2) สร้าง .env พร้อม secret ใหม่ (ครั้งแรกเท่านั้น)
if [ ! -f .env ]; then
  cp .env.example .env
  set_env() {  # แทนค่าถ้ามีตัวแปรนั้น ไม่งั้นเพิ่มท้ายไฟล์
    if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi
  }
  while IFS='=' read -r k v; do set_env "$k" "$v"; done < <(node "$HERE/gen-keys.js")
  set_env DASHBOARD_USERNAME admin
  set_env SITE_URL "https://$DOMAIN"
  set_env API_EXTERNAL_URL "https://$DOMAIN"
  set_env SUPABASE_PUBLIC_URL "https://$DOMAIN"
  set_env ENABLE_EMAIL_AUTOCONFIRM true   # ไม่มี SMTP จึงยืนยันอีเมลอัตโนมัติ
  set_env DOMAIN "$DOMAIN"
  chmod 600 .env
  echo ">> สร้าง .env แล้ว (เก็บไฟล์นี้ให้ดี ห้าม commit)"
fi

# 3) เพิ่ม Caddy (HTTPS) + receipt-api (แทน Google Apps Script)
cp "$HERE/Caddyfile" "$STACK/Caddyfile"
cp "$HERE/docker-compose.rmutsb.yml" "$STACK/docker-compose.rmutsb.yml"
rm -rf "$STACK/receipt-api" && cp -r "$HERE/receipt-api" "$STACK/receipt-api"

# 4) เปิดระบบ
DC="docker compose -f docker-compose.yml -f docker-compose.rmutsb.yml"
$DC pull --ignore-buildable
$DC up -d --build

# 5) รอฐานข้อมูลพร้อม แล้วสร้างตารางของระบบใบเสร็จ
echo ">> รอฐานข้อมูล..."
until docker compose exec -T db pg_isready -U postgres >/dev/null 2>&1; do sleep 3; done
sleep 10  # ให้ init script ของ Supabase ทำงานเสร็จ
docker compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$HERE/../supabase/schema.sql"

ANON=$(grep '^ANON_KEY=' .env | cut -d= -f2-)
echo
echo "================= เสร็จแล้ว ================="
echo "Supabase URL : https://$DOMAIN"
echo "Studio       : https://$DOMAIN  (user: admin / รหัสอยู่ใน DASHBOARD_PASSWORD ใน stack/.env)"
echo "Anon key     : $ANON"
echo "Apps Script  : https://$DOMAIN/gas        (ใส่แทน URL Google Apps Script)"
echo "Email hook   : https://$DOMAIN/gas/mail   (ต้องตั้ง SMTP_* ใน stack/.env แล้ว restart receipt-api)"
echo "Export CSV   : https://$DOMAIN/gas?action=exportCsv"
echo "นำ URL และ Anon key ไปใส่ในหน้าตั้งค่าฐานข้อมูลของระบบใบเสร็จ"
