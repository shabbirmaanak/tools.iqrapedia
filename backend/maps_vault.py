"""
Database and encryption for saved mind maps and the accounts that own them.

Kept apart from backend/db.py on purpose: people's private maps live in their
own database, and what they write (map titles, contents, their email address
and name) is encrypted before it gets there. The key is only in the server's
environment, so a copy of the database alone shows nothing readable.

Environment, all needed before anybody can sign in:
  MAPS_DB_URL, MAPS_DB_TOKEN   a Turso database used for nothing else
  MAPS_KEY                     32 random bytes in base64. Losing it loses every map.
"""

import base64
import hashlib
import hmac
import os
import zlib
from typing import Any, Dict, Optional

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException, Request

from backend import db

_client = None
_schema_ready = False

SCHEMA = (
    """CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email_hash TEXT NOT NULL UNIQUE, google_hash TEXT UNIQUE,
        email_box TEXT NOT NULL, name_box TEXT, created_at INTEGER NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, device TEXT NOT NULL,
        shared INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL)""",
    "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
    """CREATE TABLE IF NOT EXISTS codes (
        id TEXT PRIMARY KEY, email_hash TEXT NOT NULL, network TEXT NOT NULL, code_hash TEXT NOT NULL,
        tries INTEGER NOT NULL DEFAULT 0, live INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL)""",
    "CREATE INDEX IF NOT EXISTS idx_codes_email ON codes(email_hash, created_at)",
    """CREATE TABLE IF NOT EXISTS maps (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title_box TEXT NOT NULL, data_box TEXT NOT NULL,
        rev INTEGER NOT NULL DEFAULT 1, shared INTEGER NOT NULL DEFAULT 0, edit_box TEXT,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)""",
    "CREATE INDEX IF NOT EXISTS idx_maps_user ON maps(user_id, updated_at)",
    """CREATE TABLE IF NOT EXISTS versions (
        map_id TEXT NOT NULL, rev INTEGER NOT NULL, title_box TEXT NOT NULL, data_box TEXT NOT NULL,
        saved_at INTEGER NOT NULL, PRIMARY KEY (map_id, rev))""",
)


def _secret() -> bytes:
    try:
        key = base64.b64decode(os.environ.get("MAPS_KEY", ""), validate=True)
    except ValueError:
        return b""
    return key if len(key) == 32 else b""


def ready() -> bool:
    url = os.environ.get("MAPS_DB_URL", "")
    # Never the site's main database, even if both are set to it by mistake.
    return bool(_secret() and (_client is not None or (url and url != db.TURSO_DATABASE_URL)))


def client():
    global _client, _schema_ready
    if not ready():
        raise HTTPException(status_code=503, detail="Accounts are not available on this site yet.")
    if _client is None:
        _client = db._TursoHttpClient(os.environ["MAPS_DB_URL"], os.environ.get("MAPS_DB_TOKEN", ""))
    if not _schema_ready:
        for sql in SCHEMA:
            _client.execute(sql)
        _schema_ready = True
    return _client


def _derived(purpose: str) -> bytes:
    return hmac.new(_secret(), purpose.encode(), hashlib.sha256).digest()


def lock(text: Optional[str], place: str) -> Optional[str]:
    """Encrypts text. `place` says where it belongs (such as "map:ID:data"), so
    a box copied into another row or column will not open there."""
    if text is None:
        return None
    nonce = os.urandom(12)
    packed = zlib.compress(text.encode("utf-8", "replace"), 6)
    return "1." + base64.b64encode(nonce + AESGCM(_derived("boxes")).encrypt(nonce, packed, place.encode())).decode()


def unlock(box: Optional[str], place: str) -> Optional[str]:
    if box is None:
        return None
    raw = base64.b64decode(box[2:])
    try:
        return zlib.decompress(AESGCM(_derived("boxes")).decrypt(raw[:12], raw[12:], place.encode())).decode("utf-8")
    except InvalidTag:
        raise HTTPException(status_code=500, detail="This could not be opened. Please tell the site's owner.")


def tag(purpose: str, value: str) -> str:
    """A keyed fingerprint, for looking things up without storing them readable."""
    return hmac.new(_derived("tags"), f"{purpose}:{value}".encode(), hashlib.sha256).hexdigest()


def describe_caller(request: Request) -> tuple:
    """(salted network hash, usage-log fields) for a visitor. app.py replaces
    this with its own version; importing app.py from here would be circular."""
    return "", {}


def network(request: Request) -> str:
    return describe_caller(request)[0]


def usage(request: Request) -> Dict[str, Any]:
    return describe_caller(request)[1]
