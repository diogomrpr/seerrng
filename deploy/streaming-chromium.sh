#!/bin/sh
# Authentication only. Never fall back to a browser in the server's namespaces.
set -eu
export PATH=/usr/bin:/bin
test "${STREAMING_MODE:-}" = interactive
test "$(id -u)" -ne 0
test -S "$HOME/egress.sock"
STREAMING_PARENT_NET=$(readlink /proc/self/ns/net)
export STREAMING_PARENT_NET

# The short-lived capabilities apply only in the new user namespace. Bring
# up its private loopback, then remove every capability before starting Python.
exec /usr/bin/unshare --map-current-user --net --ipc --uts --keep-caps -- \
  /bin/sh -eu -c '
    /usr/bin/busybox ip link set lo up
    exec /usr/bin/setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all \
      --no-new-privs /usr/bin/python3 -I -B "$@"
  ' sh "$(dirname "$0")/streaming-landlock.py" "$@"
