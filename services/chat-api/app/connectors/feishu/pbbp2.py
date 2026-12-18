from __future__ import annotations

import base64
import hashlib
from dataclasses import dataclass, field

FRAME_METHOD_CONTROL = 0
FRAME_METHOD_DATA = 1

HEADER_TYPE = "type"
HEADER_MESSAGE_ID = "message_id"
HEADER_SUM = "sum"
HEADER_SEQ = "seq"
HEADER_TRACE_ID = "trace_id"
HEADER_BIZ_RT = "biz_rt"

MSG_TYPE_PING = "ping"
MSG_TYPE_PONG = "pong"
MSG_TYPE_EVENT = "event"
MSG_TYPE_CARD = "card"


@dataclass
class Pbbp2Header:
    key: str = ""
    value: str = ""


@dataclass
class Pbbp2Frame:
    seq_id: int = 0
    log_id: int = 0
    service: int = 0
    method: int = 0
    headers: list[Pbbp2Header] = field(default_factory=list)
    payload_encoding: str = ""
    payload_type: str = ""
    payload: bytes = b""
    log_id_new: str = ""

    def header_map(self) -> dict[str, str]:
        return {item.key: item.value for item in self.headers}


def _encode_varint(value: int) -> bytes:
    if value < 0:
        value &= (1 << 64) - 1
    out = bytearray()
    while value > 0x7F:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value & 0x7F)
    return bytes(out)


def _decode_varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        if pos >= len(buf):
            raise ValueError("Truncated protobuf varint")
        byte = buf[pos]
        pos += 1
        result |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return result, pos
        shift += 7
        if shift >= 70:
            raise ValueError("Malformed protobuf varint")


def _encode_bytes_field(field_no: int, data: bytes) -> bytes:
    if not data:
        return b""
    tag = (field_no << 3) | 2
    return _encode_varint(tag) + _encode_varint(len(data)) + data


def _encode_varint_field(field_no: int, value: int) -> bytes:
    if value == 0:
        return b""
    tag = (field_no << 3) | 0
    return _encode_varint(tag) + _encode_varint(value)


def _skip_field(buf: bytes, pos: int, wire_type: int) -> int:
    if wire_type == 0:
        _, pos = _decode_varint(buf, pos)
        return pos
    if wire_type == 1:
        return pos + 8
    if wire_type == 2:
        length, pos = _decode_varint(buf, pos)
        return pos + length
    if wire_type == 5:
        return pos + 4
    raise ValueError(f"Unsupported protobuf wire type: {wire_type}")


def encode_header(header: Pbbp2Header) -> bytes:
    return _encode_bytes_field(1, header.key.encode("utf-8")) + _encode_bytes_field(2, header.value.encode("utf-8"))


def decode_header(buf: bytes) -> Pbbp2Header:
    pos = 0
    header = Pbbp2Header()
    while pos < len(buf):
        tag, pos = _decode_varint(buf, pos)
        field_no, wire_type = tag >> 3, tag & 0x07
        if wire_type == 2 and field_no in (1, 2):
            length, pos = _decode_varint(buf, pos)
            raw = buf[pos : pos + length].decode("utf-8", errors="replace")
            pos += length
            if field_no == 1:
                header.key = raw
            else:
                header.value = raw
        else:
            pos = _skip_field(buf, pos, wire_type)
    return header


def encode_frame(frame: Pbbp2Frame) -> bytes:
    parts = [
        _encode_varint_field(1, frame.seq_id),
        _encode_varint_field(2, frame.log_id),
        _encode_varint_field(3, frame.service),
        _encode_varint_field(4, frame.method),
    ]
    for hdr in frame.headers:
        tag = (5 << 3) | 2
        encoded_hdr = encode_header(hdr)
        parts.append(_encode_varint(tag) + _encode_varint(len(encoded_hdr)) + encoded_hdr)
    parts.append(_encode_bytes_field(6, frame.payload_encoding.encode("utf-8")))
    parts.append(_encode_bytes_field(7, frame.payload_type.encode("utf-8")))
    parts.append(_encode_bytes_field(8, frame.payload))
    parts.append(_encode_bytes_field(9, frame.log_id_new.encode("utf-8")))
    return b"".join(parts)


def decode_frame(buf: bytes) -> Pbbp2Frame:
    pos = 0
    frame = Pbbp2Frame()
    while pos < len(buf):
        tag, pos = _decode_varint(buf, pos)
        field_no, wire_type = tag >> 3, tag & 0x07
        if wire_type == 0 and field_no in (1, 2, 3, 4):
            val, pos = _decode_varint(buf, pos)
            if field_no in (3, 4) and val >= (1 << 31):
                val = int(val & 0xFFFFFFFF)
                if val >= (1 << 31):
                    val -= 1 << 32
            if field_no == 1:
                frame.seq_id = val
            elif field_no == 2:
                frame.log_id = val
            elif field_no == 3:
                frame.service = val
            elif field_no == 4:
                frame.method = val
        elif wire_type == 2 and field_no in (5, 6, 7, 8, 9):
            length, pos = _decode_varint(buf, pos)
            chunk = buf[pos : pos + length]
            pos += length
            if field_no == 5:
                frame.headers.append(decode_header(chunk))
            elif field_no == 6:
                frame.payload_encoding = chunk.decode("utf-8", errors="replace")
            elif field_no == 7:
                frame.payload_type = chunk.decode("utf-8", errors="replace")
            elif field_no == 8:
                frame.payload = chunk
            elif field_no == 9:
                frame.log_id_new = chunk.decode("utf-8", errors="replace")
        else:
            pos = _skip_field(buf, pos, wire_type)
    return frame


def build_ping_frame(service_id: int) -> bytes:
    return encode_frame(
        Pbbp2Frame(
            seq_id=0,
            log_id=0,
            service=service_id,
            method=FRAME_METHOD_CONTROL,
            headers=[Pbbp2Header(key=HEADER_TYPE, value=MSG_TYPE_PING)],
        )
    )


def decrypt_feishu_webhook_payload(encrypted_b64: str, encrypt_key: str) -> str:
    """Decrypt Feishu AES-256-CBC encrypted webhook event payload."""
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    key = hashlib.sha256(encrypt_key.encode("utf-8")).digest()
    raw = base64.b64decode(encrypted_b64)
    if len(raw) <= 16:
        raise ValueError("Invalid encrypted Feishu payload")
    iv, ciphertext = raw[:16], raw[16:]
    decryptor = Cipher(algorithms.AES(key), modes.CBC(iv)).decryptor()
    padded = decryptor.update(ciphertext) + decryptor.finalize()
    pad_len = padded[-1]
    if pad_len < 1 or pad_len > 32:
        raise ValueError("Invalid PKCS7 padding in Feishu payload")
    return padded[:-pad_len].decode("utf-8")
