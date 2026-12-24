#!/bin/bash
# Keeps the desktop of one screen running and brings parts back if they are closed.
keep() { while :; do "$@"; sleep 1; done; }
xsetroot -solid '#1f4b5c'
xfsettingsd --no-daemon &
keep xfwm4 --compositor=off &
keep xfdesktop &
keep xfce4-panel --disable-wm-check &
wait
