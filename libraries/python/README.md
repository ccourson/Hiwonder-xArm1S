# xarm — Python Library

A Python library for communicating with Hiwonder xArm1S
and LeArm robotic arms and compatible controllers.

Part of the [Hiwonder-xArm1S](../../README.md)
robotics development toolkit.

## Table of Contents

- [Description](#description)
- [Software Dependencies](#software-dependencies)
- [Installation](#installation)
  - [Linux, Ubuntu, Debian and Raspberry Pi](#linux-ubuntu-debian-and-raspberry-pi)
  - [Chromebook](#chromebook)
  - [macOS](#macos)
  - [Windows](#windows)
- [USB Permissions on Linux](#usb-permissions-on-linux)
- [Automated Tests](#automated-tests)
- [Hardware Examples](#hardware-examples)
- [Troubleshooting](#troubleshooting)
- [Methods and examples](#methods-and-examples)
  - [Connecting to the xArm](#connecting-to-the-xarm)
  - [Servo](#servo)
  - [Controller](#controller)
  - [setPosition](#setposition)
  - [getPosition](#getposition)
  - [servoOff](#servooff)
  - [getBatteryVoltage](#getbatteryvoltage)
- [License](#license)

## Description

The xarm Python library provides an interface for controlling
compatible LewanSoul, Lobot and Hiwonder robotic arm controllers.

Features include:

- USB HID communication.
- Serial communication using Windows COM ports.
- Multiple USB controllers identified by serial number.
- Individual and coordinated servo movement.
- Servo position and angle reporting.
- Battery voltage monitoring.
- Communication debugging.

The primary target is the Hiwonder xArm1S.

The library supports both the xArm1S and LeArm robotic arms.

LeArm implements a subset of the xArm1S command set.
For example, LeArm does not provide servo position feedback.

Applications should account for the capabilities and servo
position ranges of the connected robot model.

Do not assume that xArm motion commands are safe for other
robot models.

## Software Dependencies

| Dependency | Purpose |
| --- | --- |
| [Python 3](https://www.python.org/) | Runtime |
| [pip](https://pypi.org/project/pip/) | Package installation |
| [HIDAPI](https://pypi.org/project/hidapi/) | USB HID communication |
| [PySerial](https://pypi.org/project/pyserial/) | Serial communication |

Python dependencies are installed automatically when
installing the local package.

Python 3.11 installation and automated regression tests
have been verified on Debian Linux.

Hardware compatibility is separate from software
installation compatibility.

## Installation

These instructions install the development version from
this repository.

The existing [PyPI distribution](https://pypi.org/project/xarm/)
may contain an older implementation.

Clone the repository:

```bash
git clone https://github.com/ccourson/Hiwonder-xArm1S.git
cd Hiwonder-xArm1S/libraries/python
```

Select the appropriate instructions for your operating system.

### Linux, Ubuntu, Debian and Raspberry Pi

Install the system prerequisites:

```bash
sudo apt update
sudo apt install python3 python3-venv python3-pip
```

Create and activate a virtual environment:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Install the local library:

```bash
python -m pip install --upgrade pip
python -m pip install -e .
```

If HIDAPI needs to be compiled from source, additional
system development packages may be required:

```bash
sudo apt install build-essential python3-dev libusb-1.0-0-dev libudev-dev
```

Avoid installing Python packages globally with sudo pip.

### Chromebook

Enable the Linux development environment in ChromeOS
and follow the Debian installation instructions above.

Python runs inside the Linux container.

USB hardware access depends on ChromeOS device sharing
and whether the device can be passed through to Linux.

Successful Python installation does not guarantee that
the robot will be accessible from the container.

### macOS

Install Python 3 using a supported Python distribution.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -e .
```

Linux udev rules do not apply to macOS.

USB HID communication on macOS requires separate hardware
verification.

### Windows

From PowerShell:

```powershell
py -3 -m venv .venv
.venv/Scripts/Activate.ps1
python -m pip install --upgrade pip
python -m pip install -e .
```

If PowerShell prevents activation, use the virtual
environment's Python executable directly:

```powershell
.venv/Scripts/python.exe -m pip install -e .
```

USB HID devices do not necessarily appear as COM ports.

COM ports are used for supported serial connections.

## USB Permissions on Linux

Linux may require additional permissions to access
the USB controller without running Python as root.

The existing xArm controller implementation uses:

| Property | Value |
| --- | --- |
| USB Vendor ID | 0483 |
| USB Product ID | 5750 |

Check that the plugdev group exists:

```bash
getent group plugdev
```

If it does not exist, create it:

```bash
sudo groupadd plugdev
```

Create a local udev rule:

```bash
sudo nano /etc/udev/rules.d/99-xarm.rules
```

Add the following rules:

```text
SUBSYSTEM=="usb", ATTR{idVendor}=="0483", ATTR{idProduct}=="5750", MODE="0660", GROUP="plugdev"
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="0483", ATTRS{idProduct}=="5750", MODE="0660", GROUP="plugdev"
```

Add your user to the group:

```bash
sudo usermod -aG plugdev "$USER"
```

Reload the rules:

```bash
sudo udevadm control --reload-rules
sudo udevadm trigger
```

Disconnect and reconnect the robot.

Log out and log back in if group membership has changed.

The appropriate device permissions depend on the HIDAPI
backend and operating environment. These rules do not
override ChromeOS USB passthrough restrictions.

The optional [xarm-dev utility](../../tools/xarm-dev/)
provides development environment setup for Debian-based
Linux systems.

## Automated Tests

The regression tests use simulated USB and serial devices.
No physical robot is required.

From the Python library directory:

```bash
python -m unittest discover -s tests -v
```

Alternatively, on systems with make installed:

```bash
make test
```

Automated tests are also executed using GitHub Actions.

## Hardware Examples

The examples directory contains programs that communicate
with physical hardware.

| Example | Purpose |
| --- | --- |
| examples/battery_voltage.py | Read battery voltage |
| examples/raw_hid.py | Demonstrate low-level HID communication |
| examples/battery_voltage_legacy.py | Historical battery example |

With a compatible robot connected and the virtual
environment active:

```bash
python examples/battery_voltage.py
```

Begin with read-only operations before attempting motion.

Keep the robot clear of people and obstacles before
executing movement commands.

Disabling servo torque may allow the arm to fall under
its own weight.

## Troubleshooting

Verify the installed dependencies:

```bash
python -m pip check
```

Verify that the expected library is being imported:

```bash
python -c "import xarm; print(xarm.__file__)"
```

Verify the communication dependencies:

```bash
python -c "import hid, serial; print('Imports OK')"
```

If USB communication fails:

- Verify that the robot is powered and connected.
- Verify that the USB cable supports data.
- Check device permissions on Linux.
- Check ChromeOS USB sharing when using a Chromebook.
- Check that the controller uses the expected USB IDs.
- Enable controller debugging.

```python
import xarm

arm = xarm.Controller('USB', debug=True)
print(arm.getBatteryVoltage())
```

A missing or invalid battery voltage response returns None.

A successful import does not guarantee successful hardware
communication.

See the [hardware documentation](../../docs/hardware.md)
for additional connectivity information.

---

## Methods and examples

### Connecting to the xArm

This example is the bare minimum to connect to the xArm via USB and read the battery voltage.

```py
import xarm

# arm is the first xArm detected which is connected to USB
arm = xarm.Controller('USB')
print('Battery voltage in volts:', arm.getBatteryVoltage())
```
Output:
> Battery voltage: 7.677

The Controller can connect to a specific xArm by appending the serial number to "USB". To find the serial number of your xArm, turn on debug, then after connecting one xArm, run this code.

```py
import xarm

arm = xarm.Controller('USB', debug=True)
```
Output:
>Serial number: 497223563535

Now knowing the serial number you can connect to a specific xArm like this example using two.

```py
import xarm

arm1 = xarm.Controller('USB497223563535')
arm2 = xarm.Controller('USB497253743535')

print('Battery voltage of arm1 in volts:', arm1.getBatteryVoltage())

print('Battery voltage of arm2 in volts:', arm2.getBatteryVoltage())
```
Output:

>Battery voltage of arm1 in volts: 7.677\
>Battery voltage of arm2 in volts: 7.662

In the same way, the Controller can connect to one or more serially connected xArms.

### Classes and Methods

<a id="servo"></a>
*class* **Servo**(*servo_id*__[__, *position=500*__]__)
<dl><dd>
Returns a <i>Servo</i> object. The Servo class is used to hold the position of a given servo in units and angle.

Properties include:
<ul>
<li>servo_id - ID of servo.</li>
<li>position - Position of servo in units (0 to 1000).</li>
<li>angle - Angle of servo in degrees (-125.0 to 125.0 in 0.25 degree integral).</li>
</ul>

The <em>position</em> parameter may be specified with an <em>int</em> value between 0 and 1000. When set to a <em>float</em> value between -125.0 to 125.0, the <em>angle</em> value is set in degrees and rounded to a 0.25 degree integral. There are 4 servo units per degree of angle.

>Note: In Python, an <em>int</em> value does not have a decimal point (500). A <em>float</em> value has a decimal point (0.0).

Setting position will also set the corresponding angle and vice versa. If <em>position</em> is not specified, it will default to '500' and <em>angle</em> will be set to '0.0'.

```py
import xarm

arm = xarm.Controller('USB')

# define servo as servo ID 1 with position 300
servo = xarm.Servo(1, 300)

print('servo ID:', servo.servo_id)
print('servo position:', servo.position)
print('servo angle:', servo.angle)
```
Output:
>servo ID: 1\
>servo position: 300\
>servo angle: -50.0
</dd></dl>

<a id="controller"></a>
*class* **Controller**(*com_port*__[__, *debug=False*__]__)
<dl><dd>
Returns a <i>Controller</i> object. The Controller class connects Python to the xArm. The port to connect to the xArm through is determined by <i>com_port</i> which can be a serial port (<code>COM5</code>) or USB port (<code>USB</code>). Multiple xArms may be connected. If more than one xArm is attached by USB, each can be identified by appending the serial number to 'USB' (<code>USB497223563535</code>). 

Optionally, when <i>debug</i> is <code>True</code>, communication diagnostic information will be printed to the terminal.

```py
# attach to xArm connected to USB
arm1 = xarm.Controller('USB')
# attach to USB connected xArm with serial number '497223563535'
arm2 = xarm.Controller('USB497223563535')
# attach to xArm connected to serial port 'COM5'
arm3 = xarm.Controller('COM5')
# enable debug
arm4 = xarm.Controller('COM6', True)        # positional argument
arm5 = xarm.Controller('COM7', debug=True)  # named argument
```
</dd></dl>

<a id="setposition"></a>
**setPosition**(*servos*__[__, *position=None*, *duration=1000*, *wait=False*__]__)
<dl><dd>
Moves one or more <em>servos</em> to a specified <em>position</em> over a <em>duration</em> and optionally <em>wait</em>s during the duration.

When <em>servos</em> is an <em>int</em> value, it represents a servo ID and the <em>position</em> parameter is required.

The <em>position</em> parameter may be an <em>int</em> to indicate a unit position (0 to 1000) or a <em>float</em> to indicate an angle in degrees (-125.0 to 125.0).

```py
# Set servo ID 1 to position 500.
arm.setPosition(1, 500)
```

When <em>servos</em> is a <em>Servo</em> object, the <em>position</em> parameter is ignored. The Servo parameter holds the position and angle.

When <em>servos</em> is a <em>list</em>, it may contain <em>Servo</em> objects or servo ID and position pairs and the <em>position</em> parameter is ignored.

```py
import xarm

arm = xarm.Controller('USB')

servo1 = xarm.Servo(1)       # assumes default unit position 500
servo2 = xarm.Servo(2, 300)  # unit position 300
servo3 = xarm.Servo(3, 90.0) # angle 90 degrees

# sets servo 1 to unit position 300 and waits the default 1 second
# before returning
arm.setPosition(1, 300, wait=True)

# sets servo 2 to unit position 700 and moves the servo at a
# rate of 2 seconds
arm.setPosition(2, 700, 2000, True)

# sets servo 3 to 45 degrees and waits the default 1 second
# before returning
arm.setPosition(3, 45.0, wait=True) 

# sets servo 2 to position 300 as defined above but continues to
# the next method before completing movement
arm.setPosition(servo2) 

# sets servos 1 and 3 as defined and continues without waiting
arm.setPosition([servo1, servo3])

# sets servos 1 to unit position 200 and servo 2 to 90 degrees
arm.setPosition([[1, 200], [2, 90.0]], wait=True) 

# Servo object and servo ID/position pairs can be combined
arm.setPosition([servo1, [2, 500], [3, 0.0]], 2000)
```
</dd></dl>

<a id="getposition"></a>
**getPosition**(*servos*__[__, *degrees=False*__]__)
<dl><dd>
Returns the current <em>position</em> of one or more <em>servos</em>.

By default, the <em>unit position</em> is returned. When <em>degrees</em> is <code>True</code>, the <em>angle</em> is returned.

The <em>servos</em> parameter may be a servo ID (1 to 6) or a <em>Servo</em> object or a list of one or more <em>Servo</em> objects.

```py
import xarm

arm = xarm.Controller('USB')

servo1 = xarm.Servo(1)
servo2 = xarm.Servo(2)
servo3 = xarm.Servo(3)

# Gets the position of servo 1 in units
position = arm.getPosition(1)
print('Servo 1 position:', position)

# Gets the position of servo 2 as defined above
position = arm.getPosition(servo2)
print('Servo 2 position:', position)

# Gets the position of servo 3 in degrees
position = arm.getPosition(3, True)
print('Servo 3 position (degrees):', position)

# Gets the position of servo 2 as defined above
# It is not necessary to set the degrees parameter
# because the Servo object performs that conversion
position = arm.getPosition([servo1, servo2, servo3])
print('Servo 1 position (degrees):', servo1.angle)
print('Servo 2 position (degrees):', servo2.angle)
print('Servo 3 position (degrees):', servo3.angle)
```
</dd></dl>

<a id="servooff"></a>
**servoOff**(__[__*servos=None*__]__)
<dl><dd>
Turns off motor of one or more servos. If <em>servos</em> parameter is not specified, will turn off all servo motors.

```py
import xarm

arm = xarm.Controller('USB')

servo2 = xarm.Servo(2)
servo5 = xarm.Servo(5)
servo6 = xarm.Servo(6)

# Turns off servo motor 1
arm.servoOff(1)

# Turns off servo motor 2
arm.servoOff(servo2)

# Turns off servo motors 3 and 4
arm.servoOff([3, 4])

# Turns off servo motors 5 and 6
arm.servoOff([servo5, servo6])
```
</dd></dl>

<a id="getbatteryvoltage"></a>
**getBatteryVoltage**()
<dl><dd>
Returns battery or power supply voltage in volts, or None if a valid response is not received.

```py
import xarm

arm = xarm.Controller('USB')

battery_voltage = arm.getBatteryVoltage()
print('Battery voltage (volts):', battery_voltage)
```
</dd></dl>


## License

Released under the [MIT License](LICENSE).

Copyright (c) 2021 Chris Courson.

This is an independent open-source project and is not
an official Hiwonder software product.
