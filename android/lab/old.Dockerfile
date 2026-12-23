FROM debian:bullseye-20230109-slim
RUN printf 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/20230128T000000Z bullseye main\ndeb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/20230128T000000Z bullseye-security main\n' > /etc/apt/sources.list \
 && apt-get -o Acquire::Retries=8 update -qq \
 && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=8 install -y -qq --no-install-recommends chromium fonts-dejavu-core libegl1 libegl-mesa0 libgles2 libgl1 libglx-mesa0 libgl1-mesa-dri mesa-vulkan-drivers xvfb > /tmp/apt.log 2>&1 || (tail -30 /tmp/apt.log; exit 1)
RUN chromium --version; ls /usr/lib/chromium
