#!/usr/bin/env bash
# Container acceptance test (Stage H). Builds nothing; runs an existing image (default signal:test).
# Checks: health; unauthenticated API -> 401 on an empty volume; first-run admin setup via the logged link;
# admin creates an rm; the rm records a decision; the decision survives a container restart on the same
# volume; security headers; the privacy scan inside the image (no parquet, no db, no secrets).
# No password is printed: generated ones stay in shell variables.
set -euo pipefail
IMAGE="${1:-signal:test}"
PORT="${PORT:-3210}"
NAME="signal-ct-$$"
VOL="signal-ct-vol-$$"
SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")"
BASE="http://127.0.0.1:${PORT}"
JAR="$(mktemp -d)"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; docker volume rm "$VOL" >/dev/null 2>&1 || true; rm -rf "$JAR"; }
trap cleanup EXIT
ok() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; exit 1; }

start() {
  docker run -d --name "$NAME" -p "${PORT}:3000" -v "${VOL}:/data" \
    -e SIGNAL_SESSION_SECRET="$SECRET" -e SIGNAL_BOOTSTRAP_ADMIN=ct.admin -e SIGNAL_PUBLIC_URL="$BASE" "$IMAGE" >/dev/null
  for _ in $(seq 1 60); do curl -fs "$BASE/api/v1/health" >/dev/null 2>&1 && return 0; sleep 1; done
  docker logs "$NAME" | tail -20; fail "server did not become healthy"
}
code() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
csrf() { awk '$6=="signal_csrf"{print $7}' "$1"; }

docker volume create "$VOL" >/dev/null
start
[ "$(curl -s "$BASE/api/v1/health")" = '{"status":"ok"}' ] && ok "health" || fail "health"
for p in /api/v1/datasets /api/v1/synthetic_wallet/2026-08-01/worklist /api/summary /api/v1/audit-log /api/v1/admin/users; do
  [ "$(code "$BASE$p")" = 401 ] || fail "unauthenticated $p not 401"
done
ok "empty volume: every data route 401 without login"
H="$(curl -sI "$BASE/")"
for h in content-security-policy x-frame-options strict-transport-security referrer-policy x-content-type-options; do
  echo "$H" | grep -qi "^$h:" || fail "missing header $h"
done
echo "$H" | grep -qi "^x-powered-by" && fail "x-powered-by present"
ok "security headers"

LINK="$(docker logs "$NAME" 2>&1 | grep -o "${BASE}/?setup=[A-Za-z0-9_-]*" | head -1)"
[ -n "$LINK" ] || fail "no setup link in logs"
TOKEN="${LINK##*setup=}"
ADMIN_PW="$(node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))")"
[ "$(code -H 'content-type: application/json' -d "{\"token\":\"$TOKEN\",\"password\":\"$ADMIN_PW\",\"display_name\":\"CT Admin\"}" "$BASE/api/v1/auth/setup")" = 201 ] || fail "setup"
[ "$(code -H 'content-type: application/json' -d "{\"token\":\"$TOKEN\",\"password\":\"$ADMIN_PW\",\"display_name\":\"x\"}" "$BASE/api/v1/auth/setup")" = 403 ] || fail "setup link reusable"
ok "first-run setup link works once"

curl -s -c "$JAR/a" -H 'content-type: application/json' -d "{\"username\":\"ct.admin\",\"password\":\"$ADMIN_PW\"}" "$BASE/api/v1/auth/login" >/dev/null
RM_PW="$(curl -s -b "$JAR/a" -H 'content-type: application/json' -H "x-csrf-token: $(csrf "$JAR/a")" \
  -d '{"username":"ct.rm","display_name":"CT RM","role":"rm"}' "$BASE/api/v1/admin/users" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).generated_password||''))")"
[ -n "$RM_PW" ] || fail "admin could not create rm"
[ "$(code -b "$JAR/a" "$BASE/api/v1/datasets")" = 403 ] || fail "admin sees data"
ok "admin creates users and sees no data"

curl -s -c "$JAR/r" -H 'content-type: application/json' -d "{\"username\":\"ct.rm\",\"password\":\"$RM_PW\"}" "$BASE/api/v1/auth/login" >/dev/null
PID="$(curl -s -b "$JAR/r" "$BASE/api/v1/synthetic_wallet/2026-08-01/worklist?action=Help&size=1" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).rows[0].pid))")"
[ "$(code -b "$JAR/r" -H 'content-type: application/json' -H "x-csrf-token: $(csrf "$JAR/r")" \
  -d "{\"pid\":\"$PID\",\"action_shown\":\"Help\",\"decision\":\"approve\",\"reason\":\"container test\"}" \
  "$BASE/api/v1/synthetic_wallet/2026-08-01/decisions")" = 201 ] || fail "decision"
ok "rm records a decision ($PID)"

docker restart "$NAME" >/dev/null
for _ in $(seq 1 60); do curl -fs "$BASE/api/v1/health" >/dev/null 2>&1 && break; sleep 1; done
curl -s -c "$JAR/r2" -H 'content-type: application/json' -d "{\"username\":\"ct.rm\",\"password\":\"$RM_PW\"}" "$BASE/api/v1/auth/login" >/dev/null
N="$(curl -s -b "$JAR/r2" "$BASE/api/v1/synthetic_wallet/2026-08-01/decisions?pid=$PID" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).decisions.length))")"
[ "$N" = 1 ] || fail "decision did not survive restart ($N)"
docker logs "$NAME" 2>&1 | grep -q "SIGNAL first-run setup" && [ "$(docker logs "$NAME" 2>&1 | grep -c 'SIGNAL first-run setup')" = 1 ] || fail "setup link printed again although an admin exists"
ok "decision and users persist across a container restart; no new setup link"

if [ -n "${UPLOAD_FIXTURE_DIR:-}" ]; then
  # D2 inside the container: admin uploads the synthetic CSVs, maps, validates, builds, and the dataset appears
  J='content-type: application/json'
  C() { csrf "$JAR/a"; }
  UP="$(curl -s -b "$JAR/a" -H "$J" -H "x-csrf-token: $(C)" -d '{"name":"ct_upload"}' "$BASE/api/v1/uploads" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).upload.id))")"
  for pair in "transactions:ledger_small.csv" "customers:accounts.csv"; do
    R="${pair%%:*}"; F="${pair##*:}"
    [ "$(code -b "$JAR/a" -H "x-csrf-token: $(C)" --data-binary "@$UPLOAD_FIXTURE_DIR/$F" "$BASE/api/v1/uploads/$UP/file?role=$R&filename=$F")" = 200 ] || fail "upload $F"
  done
  [ "$(code -b "$JAR/a" -H "$J" -H "x-csrf-token: $(C)" -d '{}' "$BASE/api/v1/uploads/$UP/profile")" = 200 ] || fail "profile"
  SPEC='{"transaction_columns":{"customer_id":"AcctRef","txn_id":"Ref","txn_date":"PostedOn","txn_type":"Kind","txn_status":"State","currency":"Ccy","amount_native":"Amt","fx_rate":"UsdPerUnit","amount_usd_supplied":"UsdAmt","channel":"Via"},"customer_columns":{"segment":"Tier","kyc_status":"KycFlag","customer_status":"AcctState","risk_rating":"Risk"},"customer_join_column":"AcctRef","date_formats":{"txn_date":"%d/%m/%Y"},"fx_direction":"usd_per_native","value_maps":{"activity_types":["CARD","BILL","CASHIN"],"bank_initiated_types":["FEE"],"completed_statuses":["OK"],"other_statuses":["DECLINED"],"kyc_pass":["Y"],"kyc_other":["N"],"customer_status_pass":["Open"],"customer_status_other":["Frozen"],"restricted":["Frozen"],"credit_block_risk":["C"],"risk_other":["A","B"]}}'
  [ "$(code -b "$JAR/a" -H "$J" -H "x-csrf-token: $(C)" -d "$SPEC" "$BASE/api/v1/uploads/$UP/spec")" = 200 ] || fail "spec"
  [ "$(code -b "$JAR/a" -H "$J" -H "x-csrf-token: $(C)" -d '{}' "$BASE/api/v1/uploads/$UP/ingest")" = 200 ] || fail "ingest"
  [ "$(code -b "$JAR/a" -H "$J" -H "x-csrf-token: $(C)" -d '{}' "$BASE/api/v1/uploads/$UP/build")" = 202 ] || fail "build start"
  for _ in $(seq 1 240); do
    S="$(curl -s -b "$JAR/a" "$BASE/api/v1/uploads/$UP" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).upload.status))")"
    [ "$S" = building ] || break; sleep 2
  done
  [ "$S" = built ] || fail "upload build ended as $S"
  docker exec "$NAME" sh -c 'ls /data/engine/up_ct_upload/*/worklist.json >/dev/null' || fail "uploaded outputs missing"
  docker exec "$NAME" sh -c 'test ! -e /data/uploads/*/transactions.csv' || fail "raw upload not deleted"
  ok "upload wizard works inside the container (raw file deleted after ingest)"
fi

docker exec "$NAME" sh -c 'test -z "$(find / -xdev \( -name "*.parquet" -o -name "*.db" -o -name ".env*" \) -not -path "/data/*" -not -path "/proc/*" 2>/dev/null)"' || fail "parquet/db/env file in image"
docker exec "$NAME" sh -c 'cd /app && python3 scripts/privacy_scan.py --root /app' && ok "privacy scan inside the image" || fail "privacy scan inside the image"
docker exec "$NAME" python3 -c "import engine, duckdb, sklearn; print('engine import ok')" >/dev/null && ok "Python engine available"
[ "$(docker exec "$NAME" id -u)" != 0 ] && ok "runs as non-root" || fail "runs as root"
echo "ALL CONTAINER CHECKS PASSED"
