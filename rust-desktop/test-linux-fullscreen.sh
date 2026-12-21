#!/usr/bin/env bash
set -euo pipefail

openbox >/tmp/drawio-fullscreen-openbox.log 2>&1 &
wm_pid=$!
"${1:?Pass the Drawio executable}" >/tmp/drawio-fullscreen.log 2>&1 &
app_pid=$!
trap 'kill "$app_pid" "$wm_pid" 2>/dev/null || true; cat /tmp/drawio-fullscreen.log' EXIT
window=$(xdotool search --sync --onlyvisible --name '^Drawio$' | head -n 1)

wait_for_state() {
  local wanted=$1
  for _ in {1..100}; do
    local state
    state=$(xprop -id "$window" _NET_WM_STATE)
    if [[ $wanted == fullscreen && $state == *'_NET_WM_STATE_FULLSCREEN'* ]] ||
       [[ $wanted == windowed && $state != *'_NET_WM_STATE_FULLSCREEN'* ]]; then
      return 0
    fi
    sleep 0.1
  done
  echo "Window did not become $wanted: $state" >&2
  return 1
}

# A normal window must have a window-manager frame, including title-bar buttons.
for _ in {1..100}; do
  frame=$(xprop -id "$window" _NET_FRAME_EXTENTS)
  if [[ $frame =~ =[[:space:]]*[0-9]+,[[:space:]]*[0-9]+,[[:space:]]*([0-9]+), ]] &&
     (( BASH_REMATCH[1] > 0 )); then
    break
  fi
  sleep 0.1
done
[[ $frame =~ =[[:space:]]*[0-9]+,[[:space:]]*[0-9]+,[[:space:]]*([0-9]+), ]]
(( BASH_REMATCH[1] > 0 ))
frame_top=${BASH_REMATCH[1]}
geometry=$(xdotool getwindowgeometry --shell "$window")
y=$(sed -n 's/^Y=//p' <<< "$geometry")
(( y >= frame_top ))

# Resizing the editor must not move its native title bar off screen.
wmctrl -ir "$window" -e 0,100,100,900,650
sleep 1
geometry=$(xdotool getwindowgeometry --shell "$window")
y=$(sed -n 's/^Y=//p' <<< "$geometry")
(( y >= 50 ))
actions=$(xprop -id "$window" _NET_WM_ALLOWED_ACTIONS)
for action in MINIMIZE MAXIMIZE_HORZ MAXIMIZE_VERT CLOSE; do
  [[ $actions == *"_NET_WM_ACTION_$action"* ]]
done

wmctrl -ir "$window" -b add,maximized_vert,maximized_horz
sleep 1
xdotool windowactivate --sync "$window"
for cycle in {1..3}; do
  echo "Native fullscreen cycle $cycle"
  # Enter native fullscreen independently of document.fullscreenElement.
  wmctrl -ir "$window" -b add,fullscreen
  wait_for_state fullscreen
  xdotool key --clearmodifiers Escape
  wait_for_state windowed
  state=$(xprop -id "$window" _NET_WM_STATE)
  [[ $state == *'_NET_WM_STATE_MAXIMIZED_VERT'* ]]
  [[ $state == *'_NET_WM_STATE_MAXIMIZED_HORZ'* ]]
  kill -0 "$app_pid"
  # Let GTK and WebKit finish handling Escape before the next native request.
  sleep 1
done
echo 'Linux title bar -> native fullscreen -> Escape -> maximized restore passed'
