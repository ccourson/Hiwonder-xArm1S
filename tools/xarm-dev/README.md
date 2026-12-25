# xarm-dev

Linux development environment and diagnostic utility for
the Hiwonder xArm1S and LeArm robotic arms.

**Version:** 0.2.0

**License:** MIT

## Features

- Python virtual environment initialization
- HIDAPI and PySerial dependency installation
- USB and raw HID device permission rules
- Development environment diagnostics
- Filtered and unfiltered HID device enumeration
- Non-transmitting HID interface access checks
- ChromeOS Linux environment detection
- Automated regression testing
- Debian package construction
- Unix manual page

## Build

From the root of the Hiwonder-xArm1S repository:

```bash
tools/xarm-dev/build.sh
```

The generated Debian package is placed in:

```text
tools/xarm-dev/dist/
```

## Install

```bash
sudo apt install ./tools/xarm-dev/dist/xarm-dev_0.2.0_all.deb
```

The package supports Debian-based Linux distributions.
Installation has been tested on Debian 12 within the
ChromeOS Linux development environment.

## Initialize a development environment

```bash
xarm-dev init .venv
source .venv/bin/activate
```

To install the Python library from this repository:

```bash
python -m pip install -e libraries/python
```

The virtual environment must be activated separately
in each new terminal session.

## Commands

| Command | Description |
| --- | --- |
| `xarm-dev init [directory]` | Initialize a Python virtual environment |
| `xarm-dev doctor` | Diagnose the development environment |
| `xarm-dev devices` | Enumerate matching USB HID interfaces |
| `xarm-dev devices --all` | Enumerate all visible HID interfaces |
| `xarm-dev devices --check-access` | Test opening matching HID interfaces |
| `xarm-dev --version` | Display version |
| `xarm-dev --help` | Display usage |
| `man xarm-dev` | Display the manual page |

The diagnostic commands do not transmit robot control
instructions.

## Linux device permissions

The package installs USB and raw HID udev rules for:

- Vendor ID: `0483`
- Product ID: `5750`

Access is granted to members of the `plugdev` group.

Check your group memberships:

```bash
id -nG
```

If necessary:

```bash
sudo usermod -aG plugdev "$USER"
```

Log out and back in after changing group membership.
Reconnect the USB device after installing the rules.

The package does not automatically modify user group
memberships.

## ChromeOS

USB visibility within the ChromeOS Linux development
environment depends on device sharing.

Physical xArm1S and LeArm controllers were recognized
by ChromeOS but were not exposed to the Linux container
in our tested Chromebook configuration.

Both controllers successfully responded to battery
voltage requests using native browser WebHID.

See the [WebHID experiment](../../experiments/webhid/)
for details.

Installing udev rules cannot make a device visible
to Linux if ChromeOS has not exposed it.

## Testing

Run the regression tests:

```bash
python3 -m unittest discover \
    -s tools/xarm-dev/tests -v
```

The tests simulate HID devices and do not require
physical hardware or administrator privileges.

Validate the Debian package with Lintian:

```bash
lintian tools/xarm-dev/dist/*.deb
```

## Remove

```bash
sudo apt remove xarm-dev
```

Removal preserves user-created Python virtual
environments and user group memberships.

## Development history

This utility was originally maintained in the
[xarm-dev repository](https://github.com/ccourson/xarm-dev).

Its source and Git history have been consolidated into
the Hiwonder-xArm1S project.

## License

[MIT](LICENSE)
