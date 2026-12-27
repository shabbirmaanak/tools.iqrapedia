"""
Minimal write access to Lisanly's own Turso database (separate from this
site's TURSO_DATABASE_URL - see api/lisanly-check.cjs, which is this
database's only other caller, read-only, from a different runtime).

Used only by the admin "upload documents" pipeline (backend/app.py's
/api/admin/upload/lisanly-* endpoints), so an admin can correct or add to
Lisanly's house_style and words tables without a code deploy: the Node
checker (api/lisanly-check.cjs) reloads these tables itself within an hour
(see its own TTL), so a write here reaches every user's spell-check without
anyone touching Vercel.
"""

import os
import time
from typing import Any, Dict, List, Optional, Tuple

from backend.db import _TursoHttpClient

LISANLY_TURSO_DATABASE_URL = os.environ.get("LISANLY_TURSO_DATABASE_URL", "")
LISANLY_TURSO_AUTH_TOKEN = os.environ.get("LISANLY_TURSO_AUTH_TOKEN", "")

_client = None


def _get_client():
    global _client
    if _client is not None:
        return _client
    if not LISANLY_TURSO_DATABASE_URL:
        return None
    try:
        _client = _TursoHttpClient(LISANLY_TURSO_DATABASE_URL, LISANLY_TURSO_AUTH_TOKEN)
        return _client
    except Exception as e:
        print(f"Lisanly Turso client init failed: {e}")
        return None


def is_configured() -> bool:
    return bool(LISANLY_TURSO_DATABASE_URL)


def check_house_style_conflicts(pairs: List[Tuple[str, str]]) -> Dict[str, Any]:
    """Splits an admin's uploaded (old_form, new_form) pairs into ones that can
    go straight into house_style (no existing row for that old_form, or an
    identical row already there) and ones that collide with an existing,
    different new_form - those need an admin decision (see
    resolve_house_style_conflict) rather than a silent overwrite."""
    client = _get_client()
    if client is None:
        return {"new": [], "conflicts": []}
    olds = list({o for o, _ in pairs})
    existing: Dict[str, str] = {}
    if olds:
        placeholders = ",".join("?" for _ in olds)
        rs = client.execute(f"SELECT old_form, new_form FROM house_style WHERE old_form IN ({placeholders})", olds)
        existing = {row[0]: row[1] for row in rs.rows}
    new_pairs, conflicts, seen = [], [], set()
    for old, new in pairs:
        if (old, new) in seen:
            continue
        seen.add((old, new))
        if old not in existing:
            new_pairs.append((old, new))
        elif existing[old] != new:
            conflicts.append({"old_form": old, "incoming_new_form": new, "existing_new_form": existing[old]})
        # else: already there verbatim, nothing to do
    return {"new": new_pairs, "conflicts": conflicts}


def bulk_insert_house_style(pairs: List[Tuple[str, str]]) -> int:
    client = _get_client()
    if client is None:
        return 0
    n = 0
    for old, new in pairs:
        try:
            client.execute(
                "INSERT INTO house_style (old_form, new_form) VALUES (?, ?) "
                "ON CONFLICT(old_form) DO NOTHING",
                [old, new],
            )
            n += 1
        except Exception:
            pass
    return n


def resolve_house_style_conflict(old_form: str, new_form: str, action: str) -> bool:
    """action: 'replace' (overwrite the existing new_form), 'skip' (do nothing).
    Unlike approved_rules, house_style maps one old_form to exactly one
    new_form, so there is no 'keep both' here."""
    client = _get_client()
    if client is None:
        return False
    if action == "skip":
        return True
    if action == "replace":
        client.execute(
            "INSERT INTO house_style (old_form, new_form) VALUES (?, ?) "
            "ON CONFLICT(old_form) DO UPDATE SET new_form = excluded.new_form",
            [old_form, new_form],
        )
        return True
    return False


def bulk_insert_words(words: List[Tuple[str, int]]) -> int:
    """Adds new entries to Lisanly's words table (word, freq). An existing
    word is left untouched - these are plain vocabulary entries with no
    single 'correct' frequency to fight over, so there is nothing for an
    admin to decide here, unlike house_style above."""
    client = _get_client()
    if client is None:
        return 0
    n = 0
    for word, freq in words:
        try:
            client.execute(
                "INSERT INTO words (word, freq) VALUES (?, ?) ON CONFLICT(word) DO NOTHING",
                [word, freq],
            )
            n += 1
        except Exception:
            pass
    return n


def ping() -> Tuple[bool, Optional[str]]:
    client = _get_client()
    if client is None:
        return False, "Not configured"
    try:
        client.execute("SELECT 1")
        return True, None
    except Exception as e:
        return False, str(e)
