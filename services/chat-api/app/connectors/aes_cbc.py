from __future__ import annotations

"""Pure-Python AES-CBC implementation with optional native acceleration.

Used for DingTalk and WeCom encrypted HTTP webhook callbacks so both chat-api
and lightweight test environments work without requiring binary C extensions.
"""

_SBOX = (
    0x63, 0x7C, 0x77, 0x7B, 0xF2, 0x6B, 0x6F, 0xC5, 0x30, 0x01, 0x67, 0x2B, 0xFE, 0xD7, 0xAB, 0x76,
    0xCA, 0x82, 0xC9, 0x7D, 0xFA, 0x59, 0x47, 0xF0, 0xAD, 0xD4, 0xA2, 0xAF, 0x9C, 0xA4, 0x72, 0xC0,
    0xB7, 0xFD, 0x93, 0x26, 0x36, 0x3F, 0xF7, 0xCC, 0x34, 0xA5, 0xE5, 0xF1, 0x71, 0xD8, 0x31, 0x15,
    0x04, 0xC7, 0x23, 0xC3, 0x18, 0x96, 0x05, 0x9A, 0x07, 0x12, 0x80, 0xE2, 0xEB, 0x27, 0xB2, 0x75,
    0x09, 0x83, 0x2C, 0x1A, 0x1B, 0x6E, 0x5A, 0xA0, 0x52, 0x3B, 0xD6, 0xB3, 0x29, 0xE3, 0x2F, 0x84,
    0x53, 0xD1, 0x00, 0xED, 0x20, 0xFC, 0xB1, 0x5B, 0x6A, 0xCB, 0xBE, 0x39, 0x4A, 0x4C, 0x58, 0xCF,
    0xD0, 0xEF, 0xAA, 0xFB, 0x43, 0x4D, 0x33, 0x85, 0x45, 0xF9, 0x02, 0x7F, 0x50, 0x3C, 0x9F, 0xA8,
    0x51, 0xA3, 0x40, 0x8F, 0x92, 0x9D, 0x38, 0xF5, 0xBC, 0xB6, 0xDA, 0x21, 0x10, 0xFF, 0xF3, 0xD2,
    0xCD, 0x0C, 0x13, 0xEC, 0x5F, 0x97, 0x44, 0x17, 0xC4, 0xA7, 0x7E, 0x3D, 0x64, 0x5D, 0x19, 0x73,
    0x60, 0x81, 0x4F, 0xDC, 0x22, 0x2A, 0x90, 0x88, 0x46, 0xEE, 0xB8, 0x14, 0xDE, 0x5E, 0x0B, 0xDB,
    0xE0, 0x32, 0x3A, 0x0A, 0x49, 0x06, 0x24, 0x5C, 0xC2, 0xD3, 0xAC, 0x62, 0x91, 0x95, 0xE4, 0x79,
    0xE7, 0xC8, 0x37, 0x6D, 0x8D, 0xD5, 0x4E, 0xA9, 0x6C, 0x56, 0xF4, 0xEA, 0x65, 0x7A, 0xAE, 0x08,
    0xBA, 0x78, 0x25, 0x2E, 0x1C, 0xA6, 0xB4, 0xC6, 0xE8, 0xDD, 0x74, 0x1F, 0x4B, 0xBD, 0x8B, 0x8A,
    0x70, 0x3E, 0xB5, 0x66, 0x48, 0x03, 0xF6, 0x0E, 0x61, 0x35, 0x57, 0xB9, 0x86, 0xC1, 0x1D, 0x9E,
    0xE1, 0xF8, 0x98, 0x11, 0x69, 0xD9, 0x8E, 0x94, 0x9B, 0x1E, 0x87, 0xE9, 0xCE, 0x55, 0x28, 0xDF,
    0x8C, 0xA1, 0x89, 0x0D, 0xBF, 0xE6, 0x42, 0x68, 0x41, 0x99, 0x2D, 0x0F, 0xB0, 0x54, 0xBB, 0x16,
)
_INV_SBOX = tuple(_SBOX.index(i) for i in range(256))
_RCON = (0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1B, 0x36)


def _xtime(val: int) -> int:
    return ((val << 1) ^ 0x1B) & 0xFF if (val & 0x80) else (val << 1)


def _gmul(a: int, b: int) -> int:
    res = 0
    for _ in range(8):
        if b & 1:
            res ^= a
        a = _xtime(a)
        b >>= 1
    return res


def _expand_key(key: bytes) -> list[list[int]]:
    nk = len(key) // 4
    nr = nk + 6
    words: list[list[int]] = [list(key[4 * i : 4 * (i + 1)]) for i in range(nk)]
    for i in range(nk, 4 * (nr + 1)):
        temp = list(words[i - 1])
        if i % nk == 0:
            temp = [_SBOX[temp[1]] ^ _RCON[i // nk], _SBOX[temp[2]], _SBOX[temp[3]], _SBOX[temp[0]]]
        elif nk > 6 and i % nk == 4:
            temp = [_SBOX[b] for b in temp]
        words.append([words[i - nk][j] ^ temp[j] for j in range(4)])
    return [[words[4 * r + c][row] for c in range(4) for row in range(4)] for r in range(nr + 1)]


def _add_round_key(state: list[int], rkey: list[int]) -> None:
    for idx in range(16):
        state[idx] ^= rkey[idx]


def _encrypt_block(block: bytes, round_keys: list[list[int]]) -> bytes:
    s = list(block)
    nr = len(round_keys) - 1
    _add_round_key(s, round_keys[0])
    for rnd in range(1, nr):
        s = [_SBOX[b] for b in s]
        s[1], s[5], s[9], s[13] = s[5], s[9], s[13], s[1]
        s[2], s[6], s[10], s[14] = s[10], s[14], s[2], s[6]
        s[3], s[7], s[11], s[15] = s[15], s[3], s[7], s[11]
        for col in range(0, 16, 4):
            a0, a1, a2, a3 = s[col], s[col + 1], s[col + 2], s[col + 3]
            t = a0 ^ a1 ^ a2 ^ a3
            s[col] ^= t ^ _xtime(a0 ^ a1)
            s[col + 1] ^= t ^ _xtime(a1 ^ a2)
            s[col + 2] ^= t ^ _xtime(a2 ^ a3)
            s[col + 3] ^= t ^ _xtime(a3 ^ a0)
        _add_round_key(s, round_keys[rnd])
    s = [_SBOX[b] for b in s]
    s[1], s[5], s[9], s[13] = s[5], s[9], s[13], s[1]
    s[2], s[6], s[10], s[14] = s[10], s[14], s[2], s[6]
    s[3], s[7], s[11], s[15] = s[15], s[3], s[7], s[11]
    _add_round_key(s, round_keys[nr])
    return bytes(s)


def _decrypt_block(block: bytes, round_keys: list[list[int]]) -> bytes:
    s = list(block)
    nr = len(round_keys) - 1
    _add_round_key(s, round_keys[nr])
    for rnd in range(nr - 1, -1, -1):
        s[1], s[5], s[9], s[13] = s[13], s[1], s[5], s[9]
        s[2], s[6], s[10], s[14] = s[10], s[14], s[2], s[6]
        s[3], s[7], s[11], s[15] = s[7], s[11], s[15], s[3]
        s = [_INV_SBOX[b] for b in s]
        _add_round_key(s, round_keys[rnd])
        if rnd > 0:
            for col in range(0, 16, 4):
                a0, a1, a2, a3 = s[col], s[col + 1], s[col + 2], s[col + 3]
                s[col] = _gmul(a0, 14) ^ _gmul(a1, 11) ^ _gmul(a2, 13) ^ _gmul(a3, 9)
                s[col + 1] = _gmul(a0, 9) ^ _gmul(a1, 14) ^ _gmul(a2, 11) ^ _gmul(a3, 13)
                s[col + 2] = _gmul(a0, 13) ^ _gmul(a1, 9) ^ _gmul(a2, 14) ^ _gmul(a3, 11)
                s[col + 3] = _gmul(a0, 11) ^ _gmul(a1, 13) ^ _gmul(a2, 9) ^ _gmul(a3, 14)
    return bytes(s)


def aes_cbc_encrypt(plaintext_padded: bytes, key: bytes, iv: bytes) -> bytes:
    if len(plaintext_padded) % 16 != 0:
        raise ValueError("Plaintext length must be a multiple of 16 bytes")
    try:
        from Crypto.Cipher import AES  # type: ignore

        return AES.new(key, AES.MODE_CBC, iv).encrypt(plaintext_padded)
    except Exception:
        pass
    rkeys = _expand_key(key)
    prev = iv
    out = bytearray()
    for offset in range(0, len(plaintext_padded), 16):
        xored = bytes(a ^ b for a, b in zip(plaintext_padded[offset : offset + 16], prev))
        prev = _encrypt_block(xored, rkeys)
        out.extend(prev)
    return bytes(out)


def aes_cbc_decrypt(ciphertext: bytes, key: bytes, iv: bytes) -> bytes:
    if not ciphertext or len(ciphertext) % 16 != 0:
        raise ValueError("Ciphertext length must be a non-empty multiple of 16 bytes")
    try:
        from Crypto.Cipher import AES  # type: ignore

        return AES.new(key, AES.MODE_CBC, iv).decrypt(ciphertext)
    except Exception:
        pass
    rkeys = _expand_key(key)
    prev = iv
    out = bytearray()
    for offset in range(0, len(ciphertext), 16):
        chunk = ciphertext[offset : offset + 16]
        dec = _decrypt_block(chunk, rkeys)
        out.extend(a ^ b for a, b in zip(dec, prev))
        prev = chunk
    return bytes(out)
