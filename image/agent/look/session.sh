#!/bin/bash
# Keeps the desktop of one screen running and brings parts back if they are closed.
keep() { while :; do "$@"; sleep 1; done; }
tidy=LD_PRELOAD=/opt/cloudpc/agent/look/desktop.so
xsetroot -solid '#6d2f60'
xfsettingsd --no-daemon &
keep xfwm4 --compositor=off &
keep env $tidy xfdesktop &
keep env $tidy xfce4-panel --disable-wm-check &
wait
