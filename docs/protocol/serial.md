# Serial transport

The controller packet can also be transmitted directly as a byte stream
without a USB HID report ID or HID padding. Existing Python and Visual Basic
implementations use 9600 baud. The conventional 8 data bits, no parity,
1 stop bit (8N1) settings follow their serial defaults.

Arduino accepts a caller-configured Stream. Confirm the device's electrical
interface and configuration before connecting an adapter.

For the planned WebSerial transport:

- Use explicit serial-port selection by the user.
- Start with 9600 baud, 8N1, no flow control, subject to hardware verification.
- Buffer incoming bytes across read operations. A read operation may return
  part of a packet or several packets.
- Parse complete frames from the stream, preserving remaining bytes.
- Set response deadlines and reject incomplete or unexpected replies.
- Avoid replaying motion on reconnect.

WebSerial operation has not yet been established by the browser hardware
experiment. The draft settings are implementation-derived, not a fresh
WebSerial test. See [commands](commands.md) for the historically observed
standalone serial error beep.
