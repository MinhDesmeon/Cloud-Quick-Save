"""
Cloud Quick-Save - Tạo khóa cố định cho extension.

Chạy:  python setup_key.py
       python setup_key.py --client-id 123456-abc.apps.googleusercontent.com

Script sẽ:
  1. Tạo cặp khóa RSA (lưu private key NGOÀI thư mục dự án: ~/.cloud-quick-save/key.pem)
  2. Ghi PUBLIC key vào trường "key" trong manifest.json
  3. In ra ID extension -> dùng ID này khi tạo OAuth Client ID trên Google Cloud
  4. (Tuỳ chọn) ghi client_id vào manifest.json
Chạy lại nhiều lần vẫn ra cùng một ID (vì dùng lại key.pem đã có).
"""
import argparse, base64, hashlib, json, sys
from pathlib import Path

try:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
except ImportError:
    sys.exit("Thiếu thư viện. Hãy chạy:  pip install cryptography")

KEY_DIR = Path.home() / ".cloud-quick-save"
KEY_FILE = KEY_DIR / "key.pem"
MANIFEST = Path(__file__).resolve().parent / "manifest.json"


def load_or_create_private_key():
    if KEY_FILE.exists():
        return serialization.load_pem_private_key(KEY_FILE.read_bytes(), password=None)
    KEY_DIR.mkdir(parents=True, exist_ok=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    KEY_FILE.write_bytes(key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption()))
    print(f"[+] Đã tạo private key mới tại: {KEY_FILE}  (KHÔNG chia sẻ file này)")
    return key


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--client-id", help="OAuth Client ID (loại Chrome Extension)")
    args = ap.parse_args()

    private_key = load_or_create_private_key()
    der = private_key.public_key().public_bytes(
        serialization.Encoding.DER,
        serialization.PublicFormat.SubjectPublicKeyInfo)
    public_b64 = base64.b64encode(der).decode()
    ext_id = hashlib.sha256(der).hexdigest()[:32].translate(
        str.maketrans("0123456789abcdef", "abcdefghijklmnop"))

    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    new = {}
    for k, v in manifest.items():
        if k == "key":
            continue
        new[k] = v
        if k == "version":
            new["key"] = public_b64
    manifest = new
    if args.client_id:
        manifest.setdefault("oauth2", {})["client_id"] = args.client_id
    MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("\n[OK] Đã ghi public key vào manifest.json")
    print(f"[ID extension]  {ext_id}")
    print("\nBước tiếp theo: tạo OAuth Client ID (loại Chrome Extension) với Item ID trên,")
    print("rồi chạy lại:  python setup_key.py --client-id <CLIENT_ID_CỦA_BẠN>")


if __name__ == "__main__":
    main()
