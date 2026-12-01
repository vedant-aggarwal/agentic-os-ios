"""Encrypts / decrypts the over-the-air IPA (ios-dev-ota.yml uploads it as a public artifact; this repo is public).

  python3 scripts/ota_crypt.py enc <in> <out>     key from env OTA_KEY
  python3 scripts/ota_crypt.py dec <in> <out>     key from env OTA_KEY or ~/.config/agentic-os/dev-signing/ota.key

Format: b"AOSOTA1\\n" + salt (16) + iv (16) + AES-256-CBC (PKCS7) of the file, key = PBKDF2-SHA256(key, salt, 200000).
"""
import os, sys

from cryptography.hazmat.primitives import hashes, padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

MAGIC = b"AOSOTA1\n"


def secret():
    k = os.environ.get("OTA_KEY")
    if not k:
        path = os.path.join(os.path.expanduser("~"), ".config", "agentic-os", "dev-signing", "ota.key")
        k = open(path).read()
    return k.strip().encode()


def derive(salt):
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=200_000).derive(secret())


def enc(src, dst):
    salt, iv = os.urandom(16), os.urandom(16)
    e = Cipher(algorithms.AES(derive(salt)), modes.CBC(iv)).encryptor()
    p = padding.PKCS7(128).padder()
    with open(src, "rb") as f, open(dst, "wb") as o:
        o.write(MAGIC + salt + iv)
        while chunk := f.read(1 << 20):
            o.write(e.update(p.update(chunk)))
        o.write(e.update(p.finalize()) + e.finalize())


def dec(src, dst):
    with open(src, "rb") as f, open(dst, "wb") as o:
        head = f.read(len(MAGIC) + 32)
        if not head.startswith(MAGIC):
            raise SystemExit("Not an Agentic OS OTA file")
        salt, iv = head[len(MAGIC):len(MAGIC) + 16], head[len(MAGIC) + 16:]
        d = Cipher(algorithms.AES(derive(salt)), modes.CBC(iv)).decryptor()
        u = padding.PKCS7(128).unpadder()
        while chunk := f.read(1 << 20):
            o.write(u.update(d.update(chunk)))
        o.write(u.update(d.finalize()) + u.finalize())


if __name__ == "__main__":
    {"enc": enc, "dec": dec}[sys.argv[1]](sys.argv[2], sys.argv[3])
