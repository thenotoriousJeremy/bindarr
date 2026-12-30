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

# Opens the app on a page. After a few launches a simulator may refuse them all ("Scene
# update failed") until it is started again; a crash comes back each time.
open_page() {
  for _ in 1 2 3; do
    if xcrun simctl launch --terminate-running-process "$UDID" $ID -sample YES -page "$1" \
      -life.players "$2" -life.you 17 -life.opponent 12 -life.third 31 -life.fourth 8; then
      sleep 8
      # Still running: it did not crash.
      ! xcrun simctl spawn "$UDID" launchctl list | grep "$ID" > /dev/null || return 0
    fi
    xcrun simctl shutdown "$UDID" || true
    xcrun simctl boot "$UDID" || true
    xcrun simctl bootstatus "$UDID" -b
  done
  return 1
}

SHOTS=0; FIRST=; BAD=
for kind in Ultra Series; do
  read -r UDID NAME <<< "$(watch $kind)" || true
  [ -n "${UDID:-}" ] || { echo "No $kind simulator"; continue; }
  FIRST=${FIRST:-$UDID}
  xcrun simctl boot "$UDID" || true
  xcrun simctl bootstatus "$UDID" -b
  xcrun simctl install "$UDID" "$APP"
  for page in collection wishlist card life four; do
    # The life totals of a game under way: only the life page shows them.
    PLAYERS=2; OPEN=$page
    [ "$page" != four ] || { PLAYERS=4; OPEN=life; }
    open_page $OPEN $PLAYERS || { echo "::error::The Watch app does not run on its $page page ($kind)."; BAD=1; continue; }
    FILE="$OUT/$(echo "$kind" | tr '[:upper:]' '[:lower:]')-$page.png"
    xcrun simctl io "$UDID" screenshot "$FILE"
    sips -g pixelWidth -g pixelHeight "$FILE" | tail -2
    SHOTS=$((SHOTS + 1))
  done
  [ "$UDID" = "$FIRST" ] || xcrun simctl shutdown "$UDID"
done
if [ -n "$BAD" ]; then
  for report in ~/Library/Logs/DiagnosticReports/BindarrWatch*; do
    [ ! -f "$report" ] || { echo "== $report"; head -c 9000 "$report"; echo; }
  done
  # The rest is still tried, and tells more.
  trap 'exit 1' EXIT
fi
[ "$SHOTS" -gt 0 ] || { echo "::error::There is no Apple Watch simulator to start the app in."; exit 1; }

# The real way round: the phone's demo sends the watch its numbers. Paired simulators do
# not always find each other, so this only warns.
[ -n "$PHONE" ] || exit 0
paired() {
  xcrun simctl list pairs -j | python3 -c "
import json, sys
print(next((p['watch']['udid'] for p in json.load(sys.stdin)['pairs'].values() if p['phone']['udid'] == '$PHONE'), ''))"
}
# A watch of another phone's cannot be paired again, so a phone without one gets a new one.
WATCH=$(paired)
[ -n "$WATCH" ] || {
  read -r TYPE RUNTIME <<< "$(xcrun simctl list devices available -j | python3 -c "
import json, sys
print(*next((x['deviceTypeIdentifier'], r) for r, l in json.load(sys.stdin)['devices'].items() for x in l if x['udid'] == '$FIRST'))")"
  NEW=$(xcrun simctl create 'Bindarr watch' "$TYPE" "$RUNTIME") && xcrun simctl pair "$NEW" "$PHONE" || true
  WATCH=$(paired)
}
[ -n "$WATCH" ] || { echo "::warning::The iPhone simulator has no watch."; exit 0; }
echo "The iPhone's watch is $WATCH"
for one in "$FIRST" "$WATCH" "$PHONE"; do xcrun simctl shutdown "$one" 2>/dev/null || true; done
xcrun simctl boot "$PHONE"; xcrun simctl boot "$WATCH"
xcrun simctl bootstatus "$PHONE" -b; xcrun simctl bootstatus "$WATCH" -b
xcrun simctl install "$WATCH" "$APP"
xcrun simctl launch "$WATCH" $ID
xcrun simctl list pairs
for try in $(seq 36); do
  # Opened again every minute: that sends again.
  [ $((try % 12)) -ne 1 ] || xcrun simctl launch --terminate-running-process "$PHONE" com.bindarr.app
  sleep 5
  DATA=$(xcrun simctl get_app_container "$WATCH" $ID data 2>/dev/null || true)
  if /usr/libexec/PlistBuddy -c 'Print :snapshot' "$DATA/Library/Preferences/$ID.plist" 2>/dev/null | grep cardsText > /dev/null; then
    sleep 10
    xcrun simctl io "$WATCH" screenshot "$OUT/from-the-phone.png"
    echo "The phone's numbers arrived on the watch."
    # Pictures need the phone, so only this watch has them. The second card asks a phone
    # whose app is closed.
    pictures() { { ls "$DATA/Library/Caches/pictures" 2>/dev/null || true; } | wc -l; }
    for card in 0 1; do
      [ $card = 0 ] || xcrun simctl terminate "$PHONE" com.bindarr.app || true
      HAD=$(pictures)
      for try in $(seq 36); do
        # Opened again every minute: a slow simulator may go back to its clock.
        [ $((try % 12)) -ne 1 ] || {
          xcrun simctl terminate "$WATCH" $ID || true
          xcrun simctl launch "$WATCH" $ID -page card -card $card || true
        }
        sleep 5
        [ "$(pictures)" -le "$HAD" ] || break
      done
      sleep 5
      xcrun simctl io "$WATCH" screenshot "$OUT/from-the-phone-card$card.png"
      if [ "$(pictures)" -gt "$HAD" ]; then echo "The picture of card $card came from the phone."
      else echo "::warning::The watch did not get the picture of card $card from the phone."; fi
    done
    xcrun simctl spawn "$WATCH" log show --last 20m --style compact --predicate "subsystem == '$ID'" || true
    exit 0
  fi
done
xcrun simctl io "$WATCH" screenshot "$OUT/from-the-phone.png" || true
xcrun simctl io "$PHONE" screenshot "$OUT/the-phone.png" || true
echo "::warning::The watch did not get the phone's numbers in the simulators."
