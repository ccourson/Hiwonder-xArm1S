# Protocol conformance data

Draft v0.1.0. See the [protocol specification](../docs/protocol/README.md).

The JSON files are language-independent conformance data, intended for
reuse by Python, Arduino, JavaScript, Forth integrations and the simulator.
They contain byte arrays in decimal to avoid language-specific hex syntax.

- `fixtures/`: logical packets, their expected interpretations, and invalid
  response cases. The voltage fixtures distinguish observed frames from
  synthetic report padding. Movement and action-group fixtures are synthetic
  examples of existing encodings, **not executable test sequences**.
- `profiles/`: model capabilities, nominal raw ranges and evidence status.
  Unverified capability does not mean unsupported.

Each fixture file is a JSON array. Positive cases contain a request and
optionally a response; each packet is an integer byte array without
transport wrapping. A response may specify `syntheticHidTail` as a repeating
byte value with which to fill the unused part of a 64-byte report. Negative
cases include a packet or input report and expected rejection code.
The validator is an offline reference interpretation of these fixtures,
not a production driver.

Run from the repository root:

```sh
python3 protocol/validate.py
```

The validator checks fixture structure, frame lengths, payload layouts,
response correlation, position bounds, and profile consistency. It opens no
hardware interfaces and sends no commands.

No live hardware operation is required for conformance testing.
