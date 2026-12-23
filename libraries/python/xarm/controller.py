from .servo import Servo
from .util import Util
import time


class Controller:
    SIGNATURE               = 0x55
    CMD_SERVO_MOVE          = 0x03
    CMD_GET_BATTERY_VOLTAGE = 0x0f
    CMD_SERVO_STOP          = 0x14
    CMD_GET_SERVO_POSITION  = 0x15

    def __init__(self, com_port, debug=False):
        if com_port.startswith('COM'):
            import serial
            self._device = serial.Serial(com_port, 9600, timeout = 1)
            self._is_serial = True
        elif com_port.startswith('USB'):
            import hid
            self._device = hid.device()
            serial_number = com_port[3:]
            if serial_number:
                self._device.open(0x0483, 0x5750, serial_number)
            else:
                self._device.open(0x0483, 0x5750)
            self._device.set_nonblocking(1)
            if debug:
                print('Serial number:', self._device.get_serial_number_string())
            self._usb_recv_event = False
            self._is_serial = False
        else:
            raise ValueError('com_port parameter incorrect.')
        self.debug = debug
        self._input_report = []

    def setPosition(self, servos, position=None, duration=1000, wait=False):
        data = bytearray([1, duration & 0xff, (duration & 0xff00) >> 8])

        if isinstance(servos, int) or isinstance(servos, float):
            if position == None:
                raise ValueError('Parameter \'position\' missing.')
            if isinstance(position, int):
                if position < 0 or position > 1000:
                    raise ValueError('Parameter \'position\' must be between 0 and 1000.')
            if isinstance(position, float):
                if position < -125.0 or position > 125.0:
                    raise ValueError('Parameter \'position\' must be between -125.0 and 125.0.')
                position = Util._angle_to_position(position)
            data.extend([servos, position & 0xff, (position & 0xff00) >> 8])
        elif isinstance(servos, Servo):
            data.extend([servos.servo_id, servos.position & 0xff, (servos.position & 0xff00) >> 8])
        elif isinstance(servos, list):
            data[0] = len(servos)
            for servo in servos:            
                if isinstance(servo, Servo):
                    data.extend([servo.servo_id, servo.position & 0xff, (servo.position & 0xff00) >> 8])
                elif len(servo) == 2 and isinstance(servo[0], int):
                    if isinstance(servo[1], int):
                        if servo[1] < 0 or servo[1] > 1000:
                            raise ValueError('Parameter \'position\' must be between 0 and 1000.')
                        position = servo[1]
                    elif isinstance(servo[1], float):
                        if servo[1] < -125.0 or servo[1] > 125.0:
                            raise ValueError('Parameter \'position\' must be between -125.0 and 125.0.')
                        position = Util._angle_to_position(servo[1])
                    data.extend([servo[0], position & 0xff, (position & 0xff00) >> 8])
                else:
                    raise ValueError('Parameter list \'servos\' is not valid.')
        else:
            raise ValueError('Parameter \'servos\' is not valid.')

        self._send(self.CMD_SERVO_MOVE, data)

        if wait:
            time.sleep(duration/1000)

    def getPosition(self, servos, degrees=False):
        if isinstance(servos, int):
            data = bytearray([1, servos])
        elif isinstance(servos, Servo):
            data = bytearray([1, servos.servo_id])
        elif isinstance(servos, list) and all(isinstance(x, Servo) for x in servos):
            data = bytearray([len(servos)])
            for servo in servos:
                data.append(servo.servo_id)
        else:
            raise ValueError('Parameter \'servos\' is not valid.')

        self._send(self.CMD_GET_SERVO_POSITION, data)

        data = self._recv(self.CMD_GET_SERVO_POSITION)

        requested = (
            [servo.servo_id for servo in servos]
            if isinstance(servos, list)
            else [servos.servo_id if isinstance(servos, Servo) else servos]
        )

        if data is None or len(data) < 1:
            raise Exception("Function 'getPosition' recv error.")

        count = data[0]

        if count != len(requested) or len(data) != 1 + count * 3:
            raise Exception("Function 'getPosition' invalid response.")

        positions = {}

        for i in range(count):
            offset = 1 + i * 3
            servo_id = data[offset]
            position = data[offset + 1] | (data[offset + 2] << 8)

            if servo_id in positions or not 0 <= position <= 1000:
                raise Exception("Function 'getPosition' invalid response.")

            positions[servo_id] = position

        if set(positions) != set(requested):
            raise Exception("Function 'getPosition' unexpected servo ID.")

        if isinstance(servos, list):
            for servo in servos:
                servo.position = positions[servo.servo_id]
        else:
            position = positions[requested[0]]
            return Util._position_to_angle(position) if degrees else position

    def servoOff(self, servos=None):
        data = bytearray([1])

        if isinstance(servos, int):
            data.append(servos)
        elif isinstance(servos, Servo):
            data.append(servos.servo_id)
        elif isinstance(servos, list):
            data[0] = len(servos)
            for servo in servos:
                if isinstance(servo, int):
                    data.append(servo)
                elif isinstance(servo, Servo):
                    data.append(servo.servo_id)
        elif servos == None:
            data = [6, 1,2,3,4,5,6]
        else:
            raise ValueError('servos parameter incorrect.')

        self._send(self.CMD_SERVO_STOP, data)

    def getBatteryVoltage(self):
        self._send(self.CMD_GET_BATTERY_VOLTAGE)
        
        data = self._recv(self.CMD_GET_BATTERY_VOLTAGE)
        if data is not None and len(data) == 2:
            return (data[1] * 256 + data[0]) / 1000.0
        return None

    def _send(self, cmd, data=None):
        if data is None:
            data = []
        if self.debug:
            print('Send Data (' + str(len(data)) + '): ' + ' '.join('{:02x}'.format(x) for x in data))

        if self._is_serial:
            self._device.flush()
            self._device.write([self.SIGNATURE, self.SIGNATURE, len(data) + 2, cmd])
            if len(data) > 0:
                self._device.write(data)
        else:  # Is USB
            report_data = [
                0, 
                self.SIGNATURE, 
                self.SIGNATURE, 
                len(data) + 2,
                cmd
            ]
            if len(data):
                report_data.extend(data)
            self._usb_recv_event = False
            self._device.write(report_data)

    def _recv(self, cmd):
        if self._is_serial:
            header = self._device.read(4)
        else:
            self._input_report = self._device.read(64, 50)
            header = self._input_report[:4]

        if len(header) != 4:
            if self.debug:
                print("Receive error: incomplete header.")
            return None

        if (
            header[0] != self.SIGNATURE
            or header[1] != self.SIGNATURE
            or header[3] != cmd
            or header[2] < 2
        ):
            if self.debug:
                print("Receive error: invalid header.")
            return None

        payload_length = header[2] - 2

        if self._is_serial:
            data = self._device.read(payload_length)
        else:
            data = self._input_report[4:4 + payload_length]

        if len(data) != payload_length:
            if self.debug:
                print("Receive error: incomplete payload.")
            return None

        if self.debug:
            print(
                "Recv Data: "
                + " ".join("{:02x}".format(x) for x in data)
            )

        return data

    def usb_event_handler(self, data, event_type):
        self._input_report = data
        self._usb_recv_event = True
        if self.debug:
            print('USB Recv Data: ' + ' '.join('{:02x}'.format(x) for x in data))