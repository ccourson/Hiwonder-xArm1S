# Safety and testing

This protocol controls physical machinery. A successfully encoded command
does not establish that a movement is safe.

- Select the correct model and verify its limits before enabling motion.
  The robots advertise identical USB identifiers.
- Keep the working volume clear. Secure the base and account for gravity,
  attached loads, pinch points, mechanical stops and cable routing.
- Do not send movement, stored action groups, raw error bytes or torque
  release automatically during connection or discovery.
- Begin physical communication testing with read-only battery voltage.
  Only request position feedback when using a model that provides it.
- Use small, deliberate movements within independently checked joint limits,
  with conservative durations and a readily accessible physical power control.
- Do not treat a transport disconnect, action-group stop, torque release
  or software timeout as a safety-rated emergency stop. Releasing torque can
  allow the arm to drop.
- Reject malformed input, invalid IDs, duplicate IDs and out-of-range values.
  Do not silently wrap or truncate numeric fields.
- Prefer a simulator and byte-level fixtures for automated tests. CI must
  not initiate physical motion.
- Never automatically retry a motion command after an uncertain delivery or
  reconnect. The previous command may already have been executed.

The legacy implementations establish useful packet layouts but are not
complete safety or validation references. New SDKs should enforce their own
validation, explicit motion authorization and model-specific limits.
