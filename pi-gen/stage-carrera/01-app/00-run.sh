#!/bin/bash -e
# App nach /opt/carrera, Dienste, Netzwerk, Kiosk-Autostart

install -d "${ROOTFS_DIR}/opt/carrera"
cp -a files/app/. "${ROOTFS_DIR}/opt/carrera/"
rm -f "${ROOTFS_DIR}/opt/carrera/start_pi.sh"
install -m 755 files/kiosk.sh "${ROOTFS_DIR}/opt/carrera/kiosk.sh"

for svc in carrera-backend carrera-gui; do
  sed "s/__USER__/${FIRST_USER_NAME}/" "files/${svc}.service" > "${ROOTFS_DIR}/etc/systemd/system/${svc}.service"
done

install -d "${ROOTFS_DIR}/etc/NetworkManager/system-connections"
install -m 600 files/carrera-eth0.nmconnection "${ROOTFS_DIR}/etc/NetworkManager/system-connections/carrera-eth0.nmconnection"

# Pi-Adresse aus der Oberfläche ändern dürfen (nur nmcli)
echo "${FIRST_USER_NAME} ALL=(root) NOPASSWD: /usr/bin/nmcli" > "${ROOTFS_DIR}/etc/sudoers.d/020_carrera-nmcli"
chmod 440 "${ROOTFS_DIR}/etc/sudoers.d/020_carrera-nmcli"

cat files/bash_profile_kiosk >> "${ROOTFS_DIR}/home/${FIRST_USER_NAME}/.bash_profile"

# Display nie abschalten
CMDLINE="${ROOTFS_DIR}/boot/firmware/cmdline.txt"
if [ -f "$CMDLINE" ] && ! grep -q consoleblank "$CMDLINE"; then
  sed -i 's/$/ consoleblank=0/' "$CMDLINE"
fi

on_chroot << EOF
chown -R ${FIRST_USER_NAME}:${FIRST_USER_NAME} /opt/carrera /home/${FIRST_USER_NAME}/.bash_profile
systemctl enable carrera-backend.service carrera-gui.service
SUDO_USER="${FIRST_USER_NAME}" raspi-config nonint do_boot_behaviour B2
EOF
