#!/usr/bin/env bash

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE="$ROOT/package"
DIST="$ROOT/dist"

if ! command -v dpkg-deb >/dev/null 2>&1; then
    echo "Error: dpkg-deb is required." >&2
    exit 1
fi

# Read metadata directly from the source control file.
NAME="$(sed -n 's/^Package: //p' "$PACKAGE/DEBIAN/control")"
VERSION="$(sed -n 's/^Version: //p' "$PACKAGE/DEBIAN/control")"
ARCH="$(sed -n 's/^Architecture: //p' "$PACKAGE/DEBIAN/control")"

if [[ -z "$NAME" || -z "$VERSION" || -z "$ARCH" ]]; then
    echo "Error: Incomplete package metadata." >&2
    exit 1
fi

mkdir -p "$DIST"

# Generate Debian package documentation.
mkdir -p "$PACKAGE/usr/share/doc/xarm-dev"
mkdir -p "$PACKAGE/usr/share/man/man1"

gzip -n -9 -c "$ROOT/docs/changelog" \
    > "$PACKAGE/usr/share/doc/xarm-dev/changelog.gz"

gzip -n -9 -c "$ROOT/docs/xarm-dev.1" \
    > "$PACKAGE/usr/share/man/man1/xarm-dev.1.gz"

cp "$ROOT/LICENSE" \
    "$PACKAGE/usr/share/doc/xarm-dev/copyright"

OUTPUT="$DIST/${NAME}_${VERSION}_${ARCH}.deb"

bash -n "$PACKAGE/usr/bin/xarm-dev"
sh -n "$PACKAGE/DEBIAN/postinst"

chmod 755 "$PACKAGE/usr/bin/xarm-dev"
chmod 755 "$PACKAGE/DEBIAN/postinst"

echo "Building $NAME $VERSION ($ARCH)"

dpkg-deb --root-owner-group --build "$PACKAGE" "$OUTPUT"

echo
echo "Package metadata:"
dpkg-deb --info "$OUTPUT"

echo
echo "Package contents:"
dpkg-deb --contents "$OUTPUT"

echo
echo "Build complete:"
echo "$OUTPUT"
