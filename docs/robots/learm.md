# LeArm

- USB identity: VID 0x0483, PID 0x5750, product LOBOT.
- Six logical servo IDs (1–6) in the existing libraries.
- USB HID battery-voltage access verified on physical hardware via WebHID.
- Supports servo movement but does not provide servo position feedback.
- The Arduino model-specific single-servo clamping logic uses 1500–2500
  for ID 1 and 500–2500 for IDs 2–6. These are implementation-derived raw
  ranges, not independently verified mechanical limits.
- The Python library currently uses the xArm raw position scale and does
  not implement a separate LeArm movement profile. This is a library gap,
  not a limitation on project-level support for LeArm.
- The raw serial error beep has not been tested on LeArm. Torque release
  and action-group support details require model-specific verification.

Do not reuse xArm1S angle conversion, feedback behavior or safe movement
limits for this model.
