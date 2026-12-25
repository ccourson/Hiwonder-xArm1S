cat > CHANGELOG.md <<'EOF'
# Changelog

## [Unreleased]

- Experimental browser-based robot communication using WebHID.
- Modernized xarm-dev development utility (v0.2.0).
- Python environment initialization and diagnostic commands.
- USB HID enumeration and non-transmitting access checks.
- ChromeOS Linux environment detection and WebHID guidance.
- Debian package build script, changelog, and manual page.
- 19 automated xarm-dev regression tests.
- Automated Debian package construction and validation
  through GitHub Actions.

### Fixed

- Preserve complete USB serial numbers when selecting
  a specific robot (issue #9).
- Prevent index errors when USB or serial responses
  are empty or incomplete (issue #5).
- Validate protocol headers and payload lengths.
- Validate servo response counts and IDs.
- Match returned servo positions by ID rather than
  assuming response order.
- Handle invalid battery voltage responses gracefully.
- Remove mutable default argument from Controller._send.

### Testing

- Added hardware-independent Python regression tests
  using simulated USB HID and serial responses.
- Verified native WebHID communication with physical xArm1S
  and LeArm controllers on ChromeOS.
- Successfully transmitted battery voltage requests and
  decoded responses from both robot models.
- Confirmed that unused HID report bytes may contain nonzero
  data and must be excluded from protocol parsing.

### Acknowledgments

- vamsikracha and jonathanrandall for reporting
  the USB serial number parsing defect.
- abkeble and the issue #5 participants for reporting
  servo response and compatibility problems.
- nathan-zeke for identifying incomplete USB response
  handling in pull request #13.
- eric-rosen for investigating LeArm compatibility
  in pull request #14.

### Added

- Consolidated project documentation.
- Hardware and connectivity documentation.
- Project development roadmap.
- Ubuntu development tools imported from xarm-dev.
- Automated Python regression testing using GitHub Actions.
- Modern Python build configuration using pyproject.toml.
- Automated package installation and dependency verification.
- Platform-specific Python installation instructions.
- Linux USB and raw HID permission guidance.

### Changed

- Reorganized Arduino, Python and Visual Basic
  implementations under libraries/.
- Updated the primary README.
- Updated Python package repository metadata.
- Standardized project-owned code and documentation
  under the MIT License.
- Added individual license files for independently
  distributed components.
- Replaced obsolete Python dependencies with HIDAPI and PySerial.
- Synchronized Python runtime and distribution version numbers.
- Separated physical hardware examples from automated regression tests.
- Modernized the Python Makefile while retaining make init.
- Updated Python installation instructions to use virtual environments.
- Clarified hardware compatibility limitations and servo safety considerations.
- Updated Debian package dependencies for isolated Python
  development environments.
- Extended udev configuration to support raw HID access.
- Replaced the tracked legacy Debian binary with a
  source-based package build process.

### Testing
- Verified clean editable installation on Debian Linux using Python 3.11.
- Verified HIDAPI and PySerial imports.
- Verified dependency integrity using pip check.
- All 19 Python regression tests passed.
- Verified all 19 xarm-dev regression tests.
- Verified Debian package construction and clean Lintian results.
- Verified installation, removal, and reinstallation on
  Debian 12 within ChromeOS.
- Confirmed that package removal preserves Python virtual
  environments and installed Python dependencies.

### Compatibility

- Existing implementation names and APIs are retained.
- Existing source code directory paths have changed.
- Original repository and imported project history
  are preserved.

## Previous Releases

Historical releases and tags remain available through
the GitHub repository.

The pre-v2-reorganization tag preserves the repository
structure before consolidation.
EOF