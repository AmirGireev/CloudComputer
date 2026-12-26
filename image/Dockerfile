# Builds the Linux desktop that every Cloud-PC starts from.
FROM debian:trixie-slim AS system
RUN rm -f /etc/apt/apt.conf.d/docker-clean \
    && sed -i '/share\/man/d' /etc/dpkg/dpkg.cfg.d/* \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends --reinstall coreutils bash grep sed tar gzip findutils util-linux \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    tigervnc-standalone-server xfwm4 xfce4-panel xfdesktop4 xfce4-settings xfce4-terminal thunar gvfs mousepad ristretto \
    orchis-gtk-theme numix-icon-theme-circle librsvg2-common xfce4-whiskermenu-plugin xfce4-docklike-plugin xarchiver thunar-archive-plugin unar 7zip \
    xfce4-taskmanager tumbler ffmpegthumbnailer vlc \
    fonts-inter fonts-dejavu-core fonts-liberation fonts-noto-color-emoji fonts-crosextra-carlito fonts-crosextra-caladea \
    dbus dbus-x11 xauth x11-utils x11-xserver-utils xclip xdg-utils xdg-user-dirs \
    python3 python3-xlib python3-gi python3-pil \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-ugly gstreamer1.0-plugins-bad gstreamer1.0-x gstreamer1.0-pulseaudio gir1.2-gst-plugins-base-1.0 \
    pulseaudio pulseaudio-utils \
    sudo git curl wget nano less zip unzip xz-utils procps htop iptables ca-certificates \
    gh openssh-client iputils-ping vim file tree jq sqlite3 man-db manpages bash-completion \
    && rm -rf /var/cache/apt/archives/*.deb

FROM system AS made
COPY desktop.c icons.py /made/
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends -o Dpkg::Options::=--force-unsafe-io gcc libc6-dev libgtk-3-dev yaru-theme-icon \
    && gcc -shared -fPIC -O2 -Wall /made/desktop.c -o /made/desktop.so $(pkg-config --cflags --libs gtk+-3.0) -ldl \
    && python3 /made/icons.py /made/icons

FROM system AS programs
COPY agent/programs.py /opt/cloudpc/agent/programs.py
RUN printf 'Dpkg::Options { "--force-unsafe-io"; };\n' > /etc/apt/apt.conf.d/90cloudpc \
    && python3 /opt/cloudpc/agent/programs.py prepare google-chrome-stable code nodejs wordcraft gridcraft deckcraft pdfcraft python3-pip python3-venv galculator xfce4-screenshooter > /tmp/programs \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive PKGSYSTEM_ENABLE_FSYNC=0 apt-get install -y --no-install-recommends $(cat /tmp/programs) \
    && python3 /opt/cloudpc/agent/programs.py fit code google-chrome-stable \
    && rm -rf /var/cache/apt/archives/*.deb /tmp/programs

FROM programs
COPY skel/ /etc/skel/
RUN useradd -m -u 1000 -c 'Cloud-PC' -s /bin/bash pc \
    && echo 'pc ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/pc \
    && mkdir -p /opt/cloudpc /var/lib/cloudpc
COPY look.py menu.svg session.sh /opt/cloudpc/
COPY --from=made /made/desktop.so /opt/cloudpc/desktop.so
COPY --from=made /made/icons /usr/share/icons/CloudPC
COPY firefox/ /opt/cloudpc/firefox/
COPY xfce/ /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/
COPY gtk.css /usr/share/themes/CloudPC/gtk-3.0/gtk.css
COPY helpers.rc /etc/xdg/xfce4/helpers.rc
COPY mimeapps.list /etc/xdg/mimeapps.list
RUN python3 /opt/cloudpc/look.py /usr/share/themes/CloudPC/xfwm4 /opt/cloudpc/wallpaper.png \
    && for app in thunar:Files xfce4-terminal:Terminal org.xfce.mousepad:Notes org.xfce.ristretto:Pictures galculator:Calculator xfce4-screenshooter:Screenshot; do \
        sed -e '/^Name\[/d' -e "0,/^Name=/s/^Name=.*/Name=${app#*:}/" "/usr/share/applications/${app%:*}.desktop" > "/usr/local/share/applications/${app%:*}.desktop"; done \
    && echo 'StartupWMClass=mousepad' | sed -i '/^\[Desktop Entry\]/r /dev/stdin' /usr/local/share/applications/org.xfce.mousepad.desktop \
    && chmod +x /opt/cloudpc/*.sh /opt/cloudpc/firefox/firefox.sh \
    && sudo -u pc mkdir -p /home/pc/Desktop /home/pc/Documents /home/pc/Downloads
COPY agent/ /opt/cloudpc/agent/
RUN python3 -c "import sys; sys.path.insert(0, '/opt/cloudpc/agent'); import files; files.remember_packages('image')"
WORKDIR /home/pc
EXPOSE 7000
CMD ["python3", "-u", "/opt/cloudpc/agent/main.py"]
