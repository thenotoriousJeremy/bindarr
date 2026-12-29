#!/usr/bin/env bash
# Starts the Apple Watch app in simulators and photographs its pages, in the sizes the
# App Store takes. Run by .github/workflows/ios.yml, on a Mac.
#
#   watch-simulator.sh <BindarrWatch.app> <folder for the pictures> [<booted iPhone with the demo open>]
set -euo pipefail
APP=$1; OUT=$2; PHONE=${3:-}
ID=com.bindarr.app.watchkitapp
mkdir -p "$OUT"
/usr/libexec/PlistBuddy -c 'Print :WKApplication' -c 'Print :WKCompanionAppBundleIdentifier' "$APP/Info.plist"
xcrun simctl list devices available | grep -i watch || true

# The newest simulator whose name holds $1, as "udid name".
watch() {
  xcrun simctl list devices available -j | python3 -c "
import json, re, sys
found = [(int(re.sub(r'\D', '', r.split('watchOS')[1])), [int(n) for n in re.findall(r'\d+', x['name'])], x['udid'], x['name'])
         for r, l in json.load(sys.stdin)['devices'].items() if 'watchOS' in r for x in l if '$1' in x['name']]
if found: print(*max(found)[2:])"
}

SHOTS=0; FIRST=
for kind in Ultra Series; do
  read -r UDID NAME <<< "$(watch $kind)" || true
  [ -n "${UDID:-}" ] || { echo "No $kind simulator"; continue; }
  FIRST=${FIRST:-$UDID}
  xcrun simctl boot "$UDID" || true
  xcrun simctl bootstatus "$UDID" -b
  xcrun simctl install "$UDID" "$APP"
  for page in collection wishlist life; do
    xcrun simctl launch --terminate-running-process "$UDID" $ID -sample YES -page $page
    sleep 8
    # Still running: it did not crash.
    xcrun simctl spawn "$UDID" launchctl list | grep "$ID" > /dev/null || { echo "::error::The Watch app is not running on its $page page."; exit 1; }
    FILE="$OUT/$(echo "$kind" | tr '[:upper:]' '[:lower:]')-$page.png"
    xcrun simctl io "$UDID" screenshot "$FILE"
    sips -g pixelWidth -g pixelHeight "$FILE" | tail -2
    SHOTS=$((SHOTS + 1))
  done
  [ "$UDID" = "$FIRST" ] || xcrun simctl shutdown "$UDID"
done
[ "$SHOTS" -gt 0 ] || { echo "::error::There is no Apple Watch simulator to start the app in."; exit 1; }

# The real way round: the phone's demo sends the watch its numbers. Paired simulators do
# not always find each other, so this only warns.
[ -n "$PHONE" ] || exit 0
echo "Pairing"
xcrun simctl terminate "$FIRST" $ID || true
xcrun simctl shutdown "$FIRST"; xcrun simctl shutdown "$PHONE"
xcrun simctl pair "$FIRST" "$PHONE" || true
xcrun simctl boot "$PHONE"; xcrun simctl boot "$FIRST"
xcrun simctl bootstatus "$PHONE" -b; xcrun simctl bootstatus "$FIRST" -b
xcrun simctl launch "$FIRST" $ID
xcrun simctl launch "$PHONE" com.bindarr.app
for _ in $(seq 18); do
  sleep 5
  DATA=$(xcrun simctl get_app_container "$FIRST" $ID data 2>/dev/null || true)
  if /usr/libexec/PlistBuddy -c 'Print :snapshot' "$DATA/Library/Preferences/$ID.plist" 2>/dev/null | grep cardsText > /dev/null; then
    xcrun simctl io "$FIRST" screenshot "$OUT/from-the-phone.png"
    echo "The phone's numbers arrived on the watch."
    exit 0
  fi
done
xcrun simctl io "$FIRST" screenshot "$OUT/from-the-phone.png" || true
echo "::warning::The watch did not get the phone's numbers in the simulators."
