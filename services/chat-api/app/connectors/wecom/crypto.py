from __future__ import annotations

import base64
import hashlib
import os
import secrets
import struct
import time
import xml.etree.ElementTree as ET
from typing import Any

from ..aes_cbc import aes_cbc_decrypt, aes_cbc_encrypt


def parse_wecom_xml(xml_text: str) -> dict[str, str]:
    root = ET.fromstring(xml_text)
    return {child.tag: (child.text or "") for child in root}


class WeComMsgCrypt:
    """Implements official WeCom WXBizMsgCrypt signature and 32-byte PKCS#7 AES-256-CBC."""

    def __init__(
        self,
        token: str,
        encoding_aes_key: str,
        allowed_receive_ids: tuple[str, ...] = (),
    ) -> None:
        self.token = token.strip()
        cleaned_key = encoding_aes_key.strip()
        if len(cleaned_key) != 43:
            raise ValueError("WeCom EncodingAESKey must be 43 characters")
        self.key = base64.b64decode(cleaned_key + "=")
        self.iv = self.key[:16]
        self.allowed_receive_ids = tuple(r for r in allowed_receive_ids if r is not None)

    def signature(self, timestamp: str, nonce: str, encrypted: str) -> str:
        parts = sorted([self.token, str(timestamp), str(nonce), str(encrypted)])
        return hashlib.sha1("".join(parts).encode("utf-8")).hexdigest()

    def verify_url(self, msg_signature: str, timestamp: str, nonce: str, echostr: str) -> str:
        return self.decrypt(msg_signature, timestamp, nonce, echostr)

    def decrypt(self, msg_signature: str, timestamp: str, nonce: str, encrypted: str) -> str:
        expected = self.signature(timestamp, nonce, encrypted)
        if not secrets.compare_digest(expected, str(msg_signature or "").strip()):
            raise ValueError("WeCom callback signature mismatch")
        raw = base64.b64decode(encrypted)
        plain = aes_cbc_decrypt(raw, self.key, self.iv)
        pad_len = plain[-1]
        if pad_len < 1 or pad_len > 32:
            raise ValueError("Invalid WeCom PKCS#7 padding")
        unpadded = plain[:-pad_len]
        msg_len = struct.unpack("!I", unpadded[16:20])[0]
        msg_bytes = unpadded[20 : 20 + msg_len]
        receive_id = unpadded[20 + msg_len :].decode("utf-8", errors="replace")
        if self.allowed_receive_ids and receive_id and receive_id not in self.allowed_receive_ids:
            raise ValueError("WeCom ReceiveId mismatch")
        return msg_bytes.decode("utf-8")

    def encrypt(
        self,
        plaintext: str,
        receive_id: str = "",
        timestamp: str = "",
        nonce: str = "",
    ) -> dict[str, Any]:
        ts = timestamp or str(int(time.time()))
        nc = nonce or secrets.token_hex(6)
        body = plaintext.encode("utf-8")
        raw = os.urandom(16) + struct.pack("!I", len(body)) + body + receive_id.encode("utf-8")
        block = 32
        pad_len = block - (len(raw) % block)
        padded = raw + bytes([pad_len] * pad_len)
        enc_b64 = base64.b64encode(aes_cbc_encrypt(padded, self.key, self.iv)).decode("ascii")
        sig = self.signature(ts, nc, enc_b64)
        return {
            "encrypt": enc_b64,
            "msgsignature": sig,
            "timestamp": ts,
            "nonce": nc,
        }
