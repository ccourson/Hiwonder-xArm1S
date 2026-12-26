# Hiwonder xArm1S

- USB identity: VID 0x0483, PID 0x5750, product LOBOT.
- Six logical servo IDs (1–6) in the existing libraries.
- Raw position range in existing implementations: 0–1000.
- The Python angle convenience mapping spans approximately -125 to +125
  degrees, at four raw units per degree. This is a software mapping, not
  a promise of safe joint travel.
- Position feedback hardware-verified via WebHID on December 26, 2026:
  all six servo positions returned in one request. WebSerial remains unverified.
- Single-servo movement hardware-verified via WebHID on December 26, 2026,
  with separate preflight and post-move position reads. Physical multi-servo
  movement and WebSerial movement are not yet verified.
- USB HID battery-voltage access verified on physical hardware via WebHID.
- The historical standalone serial error-beep observation was verified on
  this model only.

Mechanical joint limits must be configured and checked separately, even
within the nominal integer range.
