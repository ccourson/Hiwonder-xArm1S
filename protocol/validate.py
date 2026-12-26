#!/usr/bin/env python3
"""Offline conformance checks for the draft controller protocol fixtures."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class InvalidPacket(ValueError):
    pass


def require(condition, error):
    if not condition:
        raise InvalidPacket(error)


def frame(packet, expected=None, hid=False, report_id=0):
    require(all(type(b) is int and 0 <= b <= 255 for b in packet), "invalid-byte")
    if hid:
        require(report_id == 0, "unexpected-report-id")
        require(len(packet) == 64, "invalid-report-size")
    require(len(packet) >= 4, "incomplete-header")
    require(packet[:2] == [85, 85], "bad-signature")
    require(packet[2] >= 2, "invalid-length")
    end = packet[2] + 2
    require(len(packet) >= end, "incomplete-frame")
    if not hid:
        require(len(packet) == end, "unexpected-trailing-data")
    command = packet[3]
    require(expected is None or command == expected, "unexpected-command")
    return command, packet[4:end]


def u16(data, index):
    return data[index] | (data[index + 1] << 8)


def ids_valid(ids, profile):
    require(bool(ids), "invalid-payload")
    require(len(ids) == len(set(ids)), "duplicate-id")
    require(all(i in profile["servoIds"] for i in ids), "unexpected-id")


def positions(data, count, profile):
    require(count > 0 and len(data) == count * 3, "invalid-payload")
    ids = data[::3]
    ids_valid(ids, profile)
    result = {}
    for index in range(0, len(data), 3):
        sid = str(data[index])
        value = u16(data, index + 1)
        minimum, maximum = profile["nominalRawPositionRanges"][sid]
        require(minimum <= value <= maximum, "position-range")
        result[sid] = value
    return result


def decode_request(command, data, profile):
    if command == 0x03:
        require(len(data) >= 3, "invalid-payload")
        return {"durationMs": u16(data, 1),
                "positions": positions(data[3:], data[0], profile)}
    if command in (0x14, 0x15):
        require(len(data) >= 1 and len(data) == data[0] + 1, "invalid-payload")
        ids = data[1:]
        ids_valid(ids, profile)
        if command == 0x15:
            require(profile["capabilities"]["servoPositionFeedback"] != "unsupported",
                    "unsupported-command")
        return {"ids": ids}
    if command in (0x06, 0x0B):
        require(len(data) == 3, "invalid-payload")
        field = "repetitions" if command == 0x06 else "percent"
        return {"group": data[0], field: u16(data, 1)}
    if command in (0x07, 0x0F):
        require(not data, "invalid-payload")
        return {}
    raise InvalidPacket("unknown-command")


def decode_response(command, data, profile=None, requested_ids=None):
    if command == 0x0F:
        require(len(data) == 2, "invalid-payload")
        return {"millivolts": u16(data, 0)}
    if command == 0x15:
        require(bool(data) and data[0] == len(requested_ids), "invalid-payload")
        result = positions(data[1:], data[0], profile)
        require(set(map(int, result)) == set(requested_ids), "unexpected-id")
        return {"positions": result}
    raise InvalidPacket("unestablished-response")


def packet_input(item):
    packet = item["packet"]
    hid = "syntheticHidTail" in item
    if hid:
        require(len(packet) <= 64, "invalid-report-size")
        packet = packet + [item["syntheticHidTail"]] * (64 - len(packet))
    return packet, hid


def load(path):
    with path.open(encoding="utf-8") as file:
        return json.load(file)


def main():
    profiles = {p.stem: load(p) for p in sorted((ROOT / "profiles").glob("*.json"))}
    require(set(profiles) == {"xarm1s", "learm"}, "missing-profile")
    evidence = {"hardware-verified", "implementation-derived", "unsupported", "unverified"}
    for name, profile in profiles.items():
        require(profile["id"] == name, "profile-id")
        require(profile["schemaVersion"] == "0.1.0", "profile-version")
        require(profile["usb"] == {"vendorId": 0x0483, "productId": 0x5750,
                                  "reportId": 0, "reportBytes": 64}, "profile-usb")
        require(profile["servoIds"] == list(range(1, 7)), "profile-servo-ids")
        ranges = profile["nominalRawPositionRanges"]
        require(set(ranges) == set(map(str, profile["servoIds"])), "profile-range-ids")
        for low, high in ranges.values():
            require(0 <= low <= high <= 65535, "profile-range")
        require(set(profile["capabilities"].values()) <= evidence, "profile-evidence")
        require(profile["mechanicalLimitsVerified"] is False, "profile-mechanical-limits")
    require(profiles["learm"]["capabilities"]["servoPositionFeedback"] == "unsupported",
            "learm-feedback")
    require(profiles["learm"]["capabilities"]["rawSerialErrorBeep"] == "unverified",
            "learm-beep")

    checked = set()
    for path in sorted((ROOT / "fixtures").glob("*.json")):
        cases = load(path)
        require(bool(cases), "empty-fixture-file")
        for case in cases:
            name = case["name"]
            require(name not in checked, "duplicate-fixture")
            checked.add(name)
            profile = profiles.get(case.get("model"))
            try:
                if "error" in case:
                    try:
                        packet, hid = packet_input(case)
                        command, data = frame(packet, case["expectedCommand"], hid,
                                              case.get("reportId", 0))
                        decode_response(command, data, profile, case.get("requestedIds"))
                    except InvalidPacket as err:
                        if str(err) != case["error"]:
                            raise AssertionError(f"expected {case['error']}, received {err}") from err
                    else:
                        raise AssertionError("invalid packet was accepted")
                else:
                    require(case["verification"] in {"synthetic", "hardware-verified"},
                            "fixture-evidence")
                    command, data = frame(case["request"]["packet"])
                    result = decode_request(command, data, profile)
                    require(result == case.get("expected", result), "request-mismatch")
                    if "response" in case:
                        reply = case["response"]
                        # Check logical packet first, then optional synthetic HID wrapping.
                        _, body = frame(reply["packet"], command)
                        expected = {k: v for k, v in reply.items()
                                    if k not in {"packet", "syntheticHidTail"}}
                        require(decode_response(command, body, profile, result.get("ids"))
                                == expected, "response-mismatch")
                        if "syntheticHidTail" in reply:
                            packet, hid = packet_input(reply)
                            _, wrapped = frame(packet, command, hid)
                            require(wrapped == body, "hid-payload-mismatch")
                print(f"PASS {name}")
            except (InvalidPacket, AssertionError) as err:
                raise SystemExit(f"FAIL {path.name}: {name}: {err}") from err
    require(bool(checked), "no-fixtures")
    print(f"Validated {len(checked)} fixtures and {len(profiles)} profiles.")


if __name__ == "__main__":
    main()
