"""AES response decryption used by the API workbench."""

from __future__ import annotations

import base64

from Crypto.Cipher import AES
from Crypto.Util.Padding import unpad


DEFAULT_KEY = "6d2610fa0cc94bfb"


def debug_decrypt(encrypted_data: str, key_str: str = DEFAULT_KEY) -> str:
    """Decrypt an ``IV_BASE64:CIPHERTEXT_BASE64`` AES-CBC value."""
    parts = encrypted_data.strip().split(":", 1)
    if len(parts) != 2:
        raise ValueError("无效加密格式，应为 'IV:密文'")

    try:
        iv = base64.b64decode(parts[0], validate=True)
        ciphertext = base64.b64decode(parts[1], validate=True)
    except (ValueError, TypeError) as exc:
        raise ValueError("IV 或密文不是有效的 Base64") from exc

    key = key_str.encode("utf-8")
    if len(key) not in (16, 24, 32):
        raise ValueError("AES 密钥长度必须为 16、24 或 32 字节")
    if len(iv) != AES.block_size:
        raise ValueError("AES-CBC 的 IV 长度必须为 16 字节")
    if not ciphertext or len(ciphertext) % AES.block_size:
        raise ValueError("密文长度必须是 16 字节的倍数")

    plaintext_padded = AES.new(key, AES.MODE_CBC, iv).decrypt(ciphertext)
    try:
        plaintext = unpad(plaintext_padded, AES.block_size)
    except ValueError as exc:
        raise ValueError("解密失败：密钥错误、填充无效或密文损坏") from exc

    try:
        return plaintext.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("解密成功，但明文不是有效的 UTF-8 文本") from exc
