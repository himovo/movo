from __future__ import annotations

import base64
import hashlib
import os
import secrets
import struct
import time
from typing import Any

from ..aes_cbc import aes_cbc_decrypt, aes_cbc_encrypt


class DingTalkCallbackCrypto:
    """Implements DingTalk HTTP event subscription signature and AES-256-CBC codec."""

    def __init__(self, token: str, aes_key: str, owner_key: str) -> None:
        self.token = token.strip()
        cleaned_key = aes_key.strip()
        if len(cleaned_key) != 43:
            raise ValueError("DingTalk EncodingAESKey must be 43 characters")
        self.key = base64.b64decode(cleaned_key + "=")
        self.iv = self.key[:16]
        self.owner_key = owner_key.strip()

    def signature(self, timestamp: str, nonce: str, encrypted: str) -> str:
        parts = sorted([self.token, str(timestamp), str(nonce), str(encrypted)])
        return hashlib.sha1("".join(parts).encode("utf-8")).hexdigest()

    def verify_and_decrypt(self, signature: str, timestamp: str, nonce: str, encrypted: str) -> str:
        expected = self.signature(timestamp, nonce, encrypted)
        if not secrets.compare_digest(expected, str(signature or "").strip()):
            raise ValueError("DingTalk callback signature mismatch")
        raw = base64.b64decode(encrypted)
        plain = aes_cbc_decrypt(raw, self.key, self.iv)
        pad_len = plain[-1]
        if pad_len < 1 or pad_len > 32:
            raise ValueError("Invalid PKCS#7 padding in DingTalk payload")
        unpadded = plain[:-pad_len]
        msg_len = struct.unpack("!I", unpadded[16:20])[0]
        msg_bytes = unpadded[20 : 20 + msg_len]
        trailing_key = unpadded[20 + msg_len :].decode("utf-8", errors="replace")
        if self.owner_key and trailing_key and trailing_key != self.owner_key:
            raise ValueError("DingTalk callback owner key mismatch")
        return msg_bytes.decode("utf-8")

    def encrypt_response(self, plaintext: str, timestamp: str = "", nonce: str = "") -> dict[str, Any]:
        ts = timestamp or str(int(time.time() * 1000))
        nc = nonce or secrets.token_hex(6)
        body = plaintext.encode("utf-8")
        raw = os.urandom(16) + struct.pack("!I", len(body)) + body + self.owner_key.encode("utf-8")
        block = 32
        pad_len = block - (len(raw) % block)
        padded = raw + bytes([pad_len] * pad_len)
        enc_b64 = base64.b64encode(aes_cbc_encrypt(padded, self.key, self.iv)).decode("ascii")
        return {
            "msg_signature": self.signature(ts, nc, enc_b64),
            "timeStamp": ts,
            "nonce": nc,
            "encrypt": enc_b64,
        }
