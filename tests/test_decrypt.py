import base64
import json
import unittest

from Crypto.Cipher import AES
from Crypto.Util.Padding import pad

from app import decrypt_response_content
from decrypt import DEFAULT_KEY, debug_decrypt


class DecryptTests(unittest.TestCase):
    def setUp(self) -> None:
        self.plaintext = '{"code":0,"message":"成功","data":{"diamond":10000}}'
        iv = b"0123456789abcdef"
        cipher = AES.new(DEFAULT_KEY.encode("utf-8"), AES.MODE_CBC, iv)
        ciphertext = cipher.encrypt(pad(self.plaintext.encode("utf-8"), AES.block_size))
        self.encrypted = (
            base64.b64encode(iv).decode("ascii")
            + ":"
            + base64.b64encode(ciphertext).decode("ascii")
        )

    def test_decrypts_aes_cbc_value(self) -> None:
        self.assertEqual(debug_decrypt(self.encrypted), self.plaintext)

    def test_extracts_data_field_from_response(self) -> None:
        body, decrypted, error = decrypt_response_content(
            json.dumps({"data": self.encrypted})
        )
        self.assertTrue(decrypted)
        self.assertIsNone(error)
        self.assertEqual(json.loads(body)["data"]["diamond"], 10000)

    def test_leaves_plain_json_unchanged(self) -> None:
        original = '{"data":{"diamond":10000}}'
        body, decrypted, error = decrypt_response_content(original)
        self.assertEqual(body, original)
        self.assertFalse(decrypted)
        self.assertIsNone(error)

    def test_does_not_treat_normal_colon_text_as_encrypted(self) -> None:
        original = '{"data":"https://example.com/result"}'
        body, decrypted, error = decrypt_response_content(original)
        self.assertEqual(body, original)
        self.assertFalse(decrypted)
        self.assertIsNone(error)


if __name__ == "__main__":
    unittest.main()
