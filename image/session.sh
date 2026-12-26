#!/bin/bash
# Keeps the desktop of one screen running and brings parts back if they are closed.
keep() { while :; do "$@"; sleep 1; done; }
xsetroot -solid '#6d2f60'
xfsettingsd --no-daemon &
keep xfwm4 --compositor=off &
keep env LD_PRELOAD=/opt/cloudpc/desktop.so xfdesktop &
keep xfce4-panel --disable-wm-check &
wait
