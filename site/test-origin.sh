#!/bin/sh
# Run after npm run site:build. Only the local test container sees simulated Fly headers.
set -eu
cd "$(dirname "$0")"
image=$(docker build --quiet .)
container=$(docker run --rm -d -p 127.0.0.1::8080 "$image")
trap 'docker stop "$container" >/dev/null' EXIT
origin="http://$(docker port "$container" 8080/tcp)"

# Docker can accept and reset connections before Caddy starts listening.
if ! curl --fail --silent --show-error --noproxy '*' --max-time 3 \
  --retry 5 --retry-delay 1 --retry-all-errors -o /dev/null "$origin/healthz"; then
  docker logs "$container" >&2
  exit 1
fi

check_response() {
  expected=$1 hostname=$2 request_path=$3
  shift 3
  actual=$(curl --silent --show-error --max-time 5 \
    --noproxy '*' -o /dev/null -w '%{http_code} %{redirect_url}' \
    -H "Host: $hostname" "$@" "$origin$request_path")
  actual=${actual% }
  if [ "$actual" != "$expected" ]; then
    echo "$hostname$request_path: expected $expected, received $actual" >&2
    exit 1
  fi
}

edge4='Fly-Client-IP: 104.21.53.153'
edge6='Fly-Client-IP: 2606:4700:3036::1'
direct='Fly-Client-IP: 192.0.2.1'
check_response 200 localhost /healthz
check_response 403 jeeruh.fly.dev /healthz -H "$direct"
check_response 403 backlogbear.com /
check_response 403 backlogbear.com / -H 'Fly-Client-IP: invalid'
check_response 403 backlogbear.com / -H 'Fly-Client-IP: 2001:db8::1'
check_response 403 backlogbear.com / -H "$direct" -H 'X-Forwarded-For: 104.21.53.153' \
  -H 'CF-Connecting-IP: 104.21.53.153' -H 'CF-Ray: test'
check_response 403 jeeruh.fly.dev / -H "$edge4"
check_response 403 other.example / -H "$edge6"
check_response 403 www.backlogbear.com / -H "$direct"
for resource in / /demo/ /site.js /demo-board.mp4; do
  check_response 403 jeeruh.fly.dev "$resource" -H "$direct"
  check_response 403 backlogbear.com "$resource" -H "$direct"
  check_response 200 backlogbear.com "$resource" -H "$edge4"
done
check_response 200 backlogbear.com /demo/ -H "$edge6"
check_response 404 backlogbear.com /demo/api/ask -H "$edge4"
check_response 404 backlogbear.com /api/ask -H "$edge6"
check_response '301 https://backlogbear.com/demo/?ref=link' www.backlogbear.com '/demo/?ref=link' -H "$edge4"
for alias in jeeruh.com www.jeeruh.com; do
  check_response '301 https://backlogbear.com/demo/?ref=link' "$alias" '/demo/?ref=link' -H "$direct"
done
echo 'Public site origin checks passed.'
