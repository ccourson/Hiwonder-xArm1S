# Hiwonder xArm1S
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python Tests](https://github.com/ccourson/Hiwonder-xArm1S/actions/workflows/python-tests.yml/badge.svg?branch=dev)](https://github.com/ccourson/Hiwonder-xArm1S/actions/workflows/python-tests.yml)

**Open-source robotics development toolkit**

Libraries, applications, tools and documentation for programming and controlling the Hiwonder xArm1S and LeArm robotic arms.

Originally developed as **xArmServoController**, this project also supports earlier LewanSoul and Lobot controllers. The xArm1S and LeArm share a common communication protocol, with LeArm implementing a subset of the xArm1S command set. Available capabilities vary by robot model and communication interface.

![xArm 6-DOF Robotic Arm](https://i.imgur.com/tG3Fw9u.jpg)

## Getting Started

Choose an implementation based on your development environment.

| Implementation | Description |
| --- | --- |
| [Arduino](libraries/arduino/) | Embedded robot control using TTL serial communication. |
| [Python](libraries/python/) | Robot control using Python, USB HID and serial communication. |
| [Visual Basic](libraries/visual-basic/) | Example robot control using a USB-to-TTL serial adapter. |
| [Ubuntu Development Tools](tools/xarm-dev/) | Python development environment and USB device configuration. |

## Documentation

- [Hardware and Connectivity](docs/hardware.md)
- [Python API and Examples](libraries/python/README.md)
- [HIDAPI Notes](libraries/python/HIDAPI.md)
- [Arduino Documentation](libraries/arduino/README.md)
- [Visual Basic Example](libraries/visual-basic/README.md)
- [Ubuntu Development Environment](tools/xarm-dev/README.md)
- [Release History](CHANGELOG.md)

## Project Roadmap

The project is evolving into a multi-platform robotics development toolkit with an emphasis on accessibility, experimentation and education.

| Planned Component | Description |
| --- | --- |
| JavaScript SDK | Browser-based robot communication using WebHID and WebSerial. |
| xArm Studio | Visual robot control, pose management and motion sequencing. |
| API Workbench | Interactive commands and communication protocol inspection. |
| Forth Integration | Robot programming using the Chris Forth environment. |
| Simulator | Robot programming and experimentation without physical hardware. |
| Protocol Documentation | Language-independent documentation of robot communication. |

Browser applications are intended to operate without a dedicated backend server where supported by the browser and hardware.

## Related Projects

- [Chris Forth](https://github.com/ccourson/chris-forth) — An interactive Forth programming environment.
- [ChrisBot Labs](https://chrisbot.com/) — Experimental software, robotics and educational projects.

## Community

Join the [LewanSoul-xArm Enthusiast group on Facebook](https://www.facebook.com/groups/xarm6dof).

Questions, contributions, compatibility reports and suggestions are welcome through GitHub Issues and Pull Requests.

## Project History

This repository consolidates the following projects:

- [xArmServoController](https://github.com/ccourson/xArmServoController) — Original project repository.
- [xarm-dev](https://github.com/ccourson/xarm-dev) — Ubuntu development environment, now incorporated under `tools/xarm-dev/`.

Original Git history has been preserved.

## License

This project is released under the [MIT License](LICENSE).

Individual implementations and tools include their own
license files to support independent distribution.

Previously released versions remain subject to their
original licensing terms.

Copyright (c) 2021 Chris Courson

This is an independent open-source project and is not
an official Hiwonder software product.