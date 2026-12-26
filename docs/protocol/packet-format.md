# Packet format

Controller packets have the following logical layout (excluding transport
wrapping):

| Offset | Field | Size |
| --- | --- | --- |
| 0 | Signature, 0x55 | 1 byte |
| 1 | Signature, 0x55 | 1 byte |
| 2 | Length | 1 byte |
| 3 | Command | 1 byte |
| 4 onward | Payload | Variable |

The length field is the payload length plus 2. The total frame size is the
length field plus 2. A length below 2 is invalid. The largest representable
frame is 257 bytes, but actual transport and controller limits may be smaller.
The observed USB HID report holds only 64 data bytes; no multi-report
fragmentation has been established.

Multi-byte numeric fields documented here use little-endian order.
No checksum is present in the examined controller-level frames. This is not
a claim about other Hiwonder protocols.

## Example

A battery-voltage request:

```text
55 55 02 0F
```

A hardware-observed response from xArm1S:

```text
55 55 04 0F E7 1D
```

The two-byte value 0x1DE7 equals 7655 millivolts, or 7.655 V.

## Parsing requirements for new implementations

1. Require a complete four-byte header and the correct signature.
2. Require a length of at least 2 and a complete declared frame.
3. For request/reply commands, verify the expected command and validate the
   payload shape, count and IDs.
4. For HID, ignore bytes after the declared frame; they are not part of it.
   For serial, retain subsequent bytes for the next frame.
5. Reject malformed or incomplete responses. Do not substitute zero as a valid
   reading.
6. Apply an explicit deadline and serialize request/reply transactions until
   reliable response correlation is established.

These are parser and SDK design rules, not guarantees of firmware behavior.
