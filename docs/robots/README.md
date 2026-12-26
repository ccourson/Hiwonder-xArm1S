# Robot profiles

This project supports both the xArm1S and LeArm. The LeArm implements a
subset of controller commands, notably without position feedback. This is
a model capability difference, not a designation of partial project support.

| Capability | xArm1S | LeArm |
| --- | --- | --- |
| USB HID connection and battery voltage | Hardware-verified | Hardware-verified |
| Servo movement | Hardware-verified (WebHID, single servo) | Supported (existing implementation) |
| Raw position feedback | Hardware-verified (WebHID, six servos) | Unsupported |
| Servo torque release | Implementation-derived | Unverified |
| Action groups | Implementation-derived | Unverified |
| Raw serial audible error response | Hardware-verified historically | Unverified |

The existing implementations are not a full hardware/firmware compatibility
matrix. In particular, no per-model action-group test results are provided
here. USB identity alone cannot identify the model.

- [xArm1S](xarm1s.md)
- [LeArm](learm.md)
- [Machine-readable profiles](../../protocol/profiles/)
