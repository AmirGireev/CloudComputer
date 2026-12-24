# Builds the Linux desktop that every Cloud-PC starts from.
FROM debian:trixie-slim AS system
RUN rm -f /etc/apt/apt.conf.d/docker-clean \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    tigervnc-standalone-server xfwm4 xfce4-panel xfdesktop4 xfce4-settings xfce4-terminal thunar gvfs mousepad ristretto \
    firefox-esr papirus-icon-theme greybird-gtk-theme xarchiver thunar-archive-plugin \
    fonts-dejavu-core fonts-liberation fonts-noto-color-emoji \
    dbus dbus-x11 xauth x11-utils x11-xserver-utils xclip xdg-utils xdg-user-dirs \
    python3 python3-xlib python3-gi python3-pil \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-ugly gstreamer1.0-x gstreamer1.0-pulseaudio gir1.2-gst-plugins-base-1.0 \
    pulseaudio pulseaudio-utils \
    sudo git curl wget nano less zip unzip xz-utils procps htop iptables ca-certificates \
    && rm -rf /var/cache/apt/archives/*.deb

FROM system
RUN useradd -m -u 1000 -s /bin/bash pc \
    && echo 'pc ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/pc \
    && printf 'Dpkg::Options { "--force-unsafe-io"; };\n' > /etc/apt/apt.conf.d/90cloudpc \
    && mkdir -p /opt/cloudpc /var/lib/cloudpc
COPY wallpaper.py session.sh firefox.sh /opt/cloudpc/
COPY policies.json /etc/firefox-esr/policies/policies.json
COPY xfce/ /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/
COPY firefox-esr.desktop /usr/local/share/applications/firefox-esr.desktop
COPY helpers.rc /etc/xdg/xfce4/helpers.rc
RUN ln -s /etc/firefox-esr/policies/policies.json /usr/share/firefox-esr/distribution/policies.json \
    && echo 'XfdesktopIconView.view.label { background: transparent; color: #fff; text-shadow: 0 1px 3px #000; }' >> /usr/share/themes/Greybird/gtk-3.0/gtk.css \
    && python3 /opt/cloudpc/wallpaper.py /opt/cloudpc/wallpaper.png \
    && chmod +x /opt/cloudpc/*.sh \
    && ln -s /opt/cloudpc/firefox.sh /usr/local/bin/firefox-esr \
    && ln -s /opt/cloudpc/firefox.sh /usr/local/bin/firefox \
    && sudo -u pc mkdir -p /home/pc/Desktop /home/pc/Documents /home/pc/Downloads
COPY agent/ /opt/cloudpc/agent/
RUN python3 -c "import sys; sys.path.insert(0, '/opt/cloudpc/agent'); import files; files.remember_packages('image')"
WORKDIR /home/pc
EXPOSE 7000
CMD ["python3", "-u", "/opt/cloudpc/agent/main.py"]
