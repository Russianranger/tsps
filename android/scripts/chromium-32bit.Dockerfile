# The browser of client-32bit-test.mjs: Chromium 109 as a 32-bit program, from Debian's archive of January 2023. That is
# the web view of a handheld that came with Android 13 and has not updated it. Debian leaves out the browser's own way of
# drawing without a graphics chip, so Mesa does it, which needs a screen.
FROM debian:bullseye-20230109-slim
RUN printf 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/20230128T000000Z bullseye main\ndeb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/20230128T000000Z bullseye-security main\n' > /etc/apt/sources.list \
 && apt-get -o Acquire::Retries=8 update -qq \
 && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=8 install -y -qq --no-install-recommends chromium fonts-dejavu-core libgl1 libglx-mesa0 libgl1-mesa-dri xvfb > /tmp/apt.log 2>&1 || (tail -30 /tmp/apt.log; exit 1)
CMD Xvfb :99 -screen 0 1280x800x24 -nolisten tcp & sleep 2; DISPLAY=:99 exec chromium --no-sandbox --no-first-run --disable-gpu-sandbox --use-gl=angle --use-angle=gl --ignore-gpu-blocklist --autoplay-policy=no-user-gesture-required --enable-logging=stderr --remote-debugging-port=9333 '--remote-allow-origins=*' about:blank
