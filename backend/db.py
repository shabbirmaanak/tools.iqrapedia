"""
Database layer for the LSD-OCR community correction loop.
Uses a dedicated Turso (libSQL) database — separate from any other project's database.
Stores user-submitted correction suggestions and the admin-approved rules that
grow out of them, plus handwriting samples (image + corrected transcription)
collected to eventually fine-tune a handwriting OCR model. No AI involved:
this is plain CRUD plus a cached merge into the deterministic rule tables
in converter_engine.py.
"""

import base64
import os
import time
import urllib.parse
from typing import Any, Dict, List, Optional, Tuple

import requests

from backend.phonetic_normalize import normalize_key as _normalize_phonetic_key

TURSO_DATABASE_URL = os.environ.get("TURSO_DATABASE_URL", "")
TURSO_AUTH_TOKEN = os.environ.get("TURSO_AUTH_TOKEN", "")


def _value_to_wire(value: Any) -> Dict[str, Any]:
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": str(int(value))}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    if isinstance(value, (bytes, bytearray)):
        return {"type": "blob", "base64": base64.b64encode(bytes(value)).decode("ascii")}
    return {"type": "text", "value": str(value)}


def _value_from_wire(value: Dict[str, Any]) -> Any:
    t = value.get("type")
    if t == "null":
        return None
    if t == "integer":
        return int(value["value"])
    if t == "float":
        return float(value["value"])
    if t == "text":
        return value["value"]
    if t == "blob":
        # sqld may omit base64 padding; pad defensively before decoding.
        raw = value.get("base64", "")
        return base64.b64decode(raw + "=" * (-len(raw) % 4))
    return None


class _ResultSet:
    def __init__(self, result: Dict[str, Any]):
        self.rows = [tuple(_value_from_wire(v) for v in row) for row in result.get("rows", [])]
        last_id = result.get("last_insert_rowid")
        self.last_insert_rowid = int(last_id) if last_id is not None else None
        affected = result.get("affected_row_count")
        self.affected_row_count = int(affected) if affected is not None else None


class _TursoHttpClient:
    """Minimal Hrana-over-HTTP (sqld /v1/execute) client, used instead of the
    libsql_client package because its default transport is a WebSocket, which
    some network setups (proxies, strict firewalls) don't allow through."""

    def __init__(self, database_url: str, auth_token: str):
        parsed = urllib.parse.urlparse(database_url)
        scheme = "https" if parsed.scheme in ("libsql", "wss", "https") else "http"
        self._base_url = f"{scheme}://{parsed.netloc}/"
        self._headers = {"Authorization": f"Bearer {auth_token}"} if auth_token else {}

    def execute(self, sql: str, args: Optional[List[Any]] = None) -> _ResultSet:
        wire_args = [_value_to_wire(a) for a in (args or [])]
        body = {"stmt": {"sql": sql, "args": wire_args, "named_args": [], "want_rows": True}}
        resp = requests.post(
            urllib.parse.urljoin(self._base_url, "v1/execute"),
            json=body, headers=self._headers, timeout=20,
        )
        if not resp.ok:
            raise RuntimeError(f"Turso request failed ({resp.status_code}): {resp.text[:300]}")
        data = resp.json()
        return _ResultSet(data["result"])


_client = None


def _get_client():
    """Lazily creates the Turso HTTP client. Returns None if not configured."""
    global _client
    if _client is not None:
        return _client
    if not TURSO_DATABASE_URL:
        return None
    try:
        _client = _TursoHttpClient(TURSO_DATABASE_URL, TURSO_AUTH_TOKEN)
        return _client
    except Exception as e:
        print(f"Turso client init failed: {e}")
        return None


def init_schema() -> bool:
    """Creates the suggestions and approved_rules tables if they don't exist."""
    client = _get_client()
    if client is None:
        return False
    client.execute("""
        CREATE TABLE IF NOT EXISTS suggestions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            original_snippet TEXT NOT NULL,
            corrected_snippet TEXT NOT NULL,
            context TEXT,
            preset TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            submitted_at TEXT NOT NULL,
            reviewed_at TEXT,
            reviewer_note TEXT
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS approved_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_pattern TEXT NOT NULL,
            target_pattern TEXT NOT NULL,
            preset TEXT NOT NULL DEFAULT 'alkanz_normal',
            added_at TEXT NOT NULL,
            source_suggestion_id INTEGER,
            trust_level TEXT NOT NULL DEFAULT 'reviewed',
            UNIQUE(source_pattern, target_pattern, preset)
        )
    """)
    try:
        # Migrates a database created before trust_level existed. Fails harmlessly
        # (duplicate column) once the column is already there.
        client.execute("ALTER TABLE approved_rules ADD COLUMN trust_level TEXT NOT NULL DEFAULT 'reviewed'")
    except Exception:
        pass
    client.execute("""
        CREATE TABLE IF NOT EXISTS handwriting_samples (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            image_blob BLOB NOT NULL,
            image_mime TEXT NOT NULL,
            transcription TEXT NOT NULL,
            context TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            submitted_at TEXT NOT NULL,
            reviewed_at TEXT,
            reviewer_note TEXT
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS usage_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool TEXT NOT NULL,
            bytes_in INTEGER NOT NULL DEFAULT 0,
            units INTEGER NOT NULL DEFAULT 0,
            unit_label TEXT,
            user_hash TEXT,
            country TEXT,
            country_name TEXT,
            continent TEXT,
            created_at TEXT NOT NULL
        )
    """)
    try:
        client.execute("ALTER TABLE usage_events ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0")
    except Exception:
        pass
    client.execute("""
        CREATE TABLE IF NOT EXISTS admin_devices (
            device_hash TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            added_at TEXT NOT NULL
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS feedback_submissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool TEXT NOT NULL,
            message TEXT NOT NULL,
            contact TEXT,
            status TEXT NOT NULL DEFAULT 'new',
            submitted_at TEXT NOT NULL
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS blob_cleanup_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ran_at TEXT NOT NULL,
            deleted_previews INTEGER NOT NULL DEFAULT 0,
            deleted_pagination INTEGER NOT NULL DEFAULT 0,
            deleted_orphans INTEGER NOT NULL DEFAULT 0,
            store_bytes INTEGER,
            store_count INTEGER,
            error TEXT
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS error_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool TEXT NOT NULL,
            path TEXT,
            message TEXT NOT NULL,
            detail TEXT,
            created_at TEXT NOT NULL,
            resolved INTEGER NOT NULL DEFAULT 0,
            resolved_at TEXT
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS lisanly_word_lookups (
            word TEXT NOT NULL,
            issue_type TEXT NOT NULL,
            flagged_count INTEGER NOT NULL DEFAULT 0,
            last_seen TEXT NOT NULL,
            PRIMARY KEY (word, issue_type)
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS mindmap_interest (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL
        )
    """)
    client.execute("""
        CREATE TABLE IF NOT EXISTS tools (
            slug TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            tagline TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT 'build',
            enabled INTEGER NOT NULL DEFAULT 1,
            disabled_reason TEXT,
            updated_at TEXT NOT NULL
        )
    """)
    # Migrates a database created before the homepage's "Just launched"
    # spotlight strip existed. Each fails harmlessly (duplicate column) once
    # it's already there.
    try:
        client.execute("ALTER TABLE tools ADD COLUMN spotlight INTEGER NOT NULL DEFAULT 0")
    except Exception:
        pass
    try:
        client.execute("ALTER TABLE tools ADD COLUMN spotlight_order INTEGER NOT NULL DEFAULT 0")
    except Exception:
        pass
    _seed_default_tools(client)
    _seed_default_spotlight(client)
    return True


# The homepage's actual, current tile content (frontend/index.html) as of the
# tool on/off + CRUD feature shipping - seeded once so nothing changes on the
# public site the moment this table starts existing. Every admin edit after
# that lives only in the DB; this dict is never read again once a row exists.
_DEFAULT_TOOLS = [
    ("awraq", "Awraq Booklet Converter", "RTL 2-up imposition \u00b7 A5 / A4", "auto_stories",
     "Upload a long sermon PDF and split it into print-ready, right-to-left saddle-stitch booklet sets \u2014 download, print, fold, and staple."),
    ("pagination", "Insert Page Numbers", "Word \u00b7 PDF \u00b7 Images", "format_list_numbered",
     "Paginate a Word document, PDF, or image with Western, Eastern Arabic-Indic (\u0661\u0662\u0663), or Persian/Urdu digits in any font."),
    ("converter", "Document & OCR Converter", "Alkanz / Kanzmarjan \u2192 Word", "document_scanner",
     "Recover an editable Word file from a PDF and repair broken legacy Lisan al-Dawat font encodings using community-verified layouts."),
    ("office", "PDF & Office Converter", "PDF \u00b7 DOCX \u00b7 XLSX \u00b7 PPTX", "swap_horiz",
     "Switch between PDF and editable Word, Excel, or PowerPoint \u2014 with local OCR fallback for flattened scans."),
    ("lisanly", "Lisanly", "Spell checker", "spellcheck",
     "Spell checker for Lisan al-Dawat following house style. Catches misspellings and letter-form mismatches as you type."),
    ("phonetic", "Phonetic Typing", "Bidirectional live", "translate",
     "Type English phonetically \u2014 like a WhatsApp message \u2014 and see it turned into Lisan al-Dawat script live, in either direction."),
    ("doubletap", "Double-Tap Letter Fix", "Unicode repair", "keyboard",
     "Fix old text where a letter was pressed twice (\u0633\u0633, \u0643\u0643, \u062b\u062b) into the single Unicode character \u06af\u060c \u0679\u060c \u0686\u060c \u06ba\u060c \u06d2 or \u067e."),
    ("abjad", "Abjad \u00b7 \u0627\u0628\u062c\u062f", "Abjad \u00b7 tarikh \u00b7 Arabic check", "calculate",
     "Abjad (hisab al-jummal) calculator with a letter-by-letter breakdown, a tarikh chronogram maker, and a built-in Arabic grammar check. Nothing you type leaves this page."),
    ("chogadiya", "Chogadiya", "Planetary hours clock", "schedule",
     "Shows the present Chogadiya (day and night planetary hour) for your place, and whether it is excellent, good, normal, or unfavourable \u2014 plus the full Sa'at list for any date."),
    ("mindmap", "Mind Maps & Workflows", "Free \u00b7 nothing leaves your browser", "account_tree",
     "Make mind maps, workflows, screen displays, flashcards and quizzes in English, Arabic, Lisan al-Dawat or Urdu. Nothing you make is sent anywhere \u2014 every map stays only in this browser."),
]


def _seed_default_tools(client) -> None:
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    for slug, name, tagline, icon, desc in _DEFAULT_TOOLS:
        client.execute(
            "INSERT OR IGNORE INTO tools (slug, display_name, tagline, description, icon, enabled, updated_at) "
            "VALUES (?, ?, ?, ?, ?, 1, ?)",
            [slug, name, tagline, desc, icon, now],
        )


# The homepage's "Just launched" strip (frontend/index.html) as of the
# spotlight feature shipping, so production doesn't change the moment the
# spotlight/spotlight_order columns start existing. Runs once: it's a no-op
# as soon as any row already has spotlight set, so it never overwrites an
# admin's later choices (including "remove everything from the strip").
_DEFAULT_SPOTLIGHT = ["chogadiya", "abjad", "mindmap"]


def _seed_default_spotlight(client) -> None:
    rs = client.execute("SELECT COUNT(*) FROM tools WHERE spotlight = 1")
    if (rs.rows[0][0] or 0) > 0:
        return
    for order, slug in enumerate(_DEFAULT_SPOTLIGHT, start=1):
        client.execute(
            "UPDATE tools SET spotlight = 1, spotlight_order = ? WHERE slug = ?",
            [order, slug],
        )


def _tool_row_to_dict(row: Tuple) -> Dict[str, Any]:
    slug, display_name, tagline, description, icon, enabled, disabled_reason, updated_at, spotlight, spotlight_order = row
    return {
        "slug": slug, "display_name": display_name, "tagline": tagline,
        "description": description, "icon": icon, "enabled": bool(enabled),
        "disabled_reason": disabled_reason, "updated_at": updated_at,
        "spotlight": bool(spotlight), "spotlight_order": spotlight_order,
    }


_TOOLS_SELECT_COLUMNS = (
    "slug, display_name, tagline, description, icon, enabled, disabled_reason, "
    "updated_at, spotlight, spotlight_order"
)


def list_tools() -> List[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return []
    rs = client.execute(f"SELECT {_TOOLS_SELECT_COLUMNS} FROM tools ORDER BY slug")
    return [_tool_row_to_dict(row) for row in rs.rows]


def get_tool(slug: str) -> Optional[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return None
    rs = client.execute(
        f"SELECT {_TOOLS_SELECT_COLUMNS} FROM tools WHERE slug = ?",
        [slug],
    )
    if not rs.rows:
        return None
    return _tool_row_to_dict(rs.rows[0])


def list_spotlight_tools() -> List[Dict[str, Any]]:
    """The homepage's "Just launched" strip: every enabled tool marked
    spotlight, in the admin's chosen order."""
    return sorted(
        (t for t in list_tools() if t["spotlight"] and t["enabled"]),
        key=lambda t: (t["spotlight_order"], t["slug"]),
    )


_TOOLS_UPDATABLE_FIELDS = (
    "display_name", "tagline", "description", "icon", "enabled", "disabled_reason",
    "spotlight", "spotlight_order",
)


def update_tool(slug: str, fields: Dict[str, Any]) -> bool:
    """Partial update - only keys in fields are changed. `enabled`/`spotlight`
    may be a bool or 0/1. Clears disabled_reason automatically when
    re-enabling, since a stale reason from the last time it was off would be
    misleading."""
    client = _get_client()
    if client is None:
        return False
    sets, args = [], []
    for key in _TOOLS_UPDATABLE_FIELDS:
        if key not in fields:
            continue
        value = fields[key]
        if key in ("enabled", "spotlight"):
            value = 1 if value else 0
        elif key == "spotlight_order":
            value = int(value)
        sets.append(f"{key} = ?")
        args.append(value)
    if "enabled" in fields and fields["enabled"] and "disabled_reason" not in fields:
        sets.append("disabled_reason = ?")
        args.append(None)
    if not sets:
        return False
    sets.append("updated_at = ?")
    args.append(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    args.append(slug)
    rs = client.execute(f"UPDATE tools SET {', '.join(sets)} WHERE slug = ?", args)
    _invalidate_tools_cache()
    return (rs.affected_row_count or 0) > 0


# Every gated page/API route checks a tool's enabled state - caching this
# in memory avoids a Turso round trip on every single request. 20s is short
# enough that a toggle in the admin dashboard takes effect almost
# immediately, and is also cleared immediately on update_tool() above.
_TOOLS_CACHE_TTL = 20
_tools_cache: Dict[str, Any] = {"data": None, "ts": 0.0}


def _invalidate_tools_cache() -> None:
    _tools_cache["data"] = None
    _tools_cache["ts"] = 0.0


def get_tool_cached(slug: str) -> Optional[Dict[str, Any]]:
    now = time.time()
    if _tools_cache["data"] is None or (now - _tools_cache["ts"]) > _TOOLS_CACHE_TTL:
        _tools_cache["data"] = {t["slug"]: t for t in list_tools()}
        _tools_cache["ts"] = now
    return _tools_cache["data"].get(slug)


def add_suggestion(original_snippet: str, corrected_snippet: str, context: str = "", preset: str = "alkanz_normal") -> Optional[int]:
    client = _get_client()
    if client is None:
        return None
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    rs = client.execute(
        "INSERT INTO suggestions (original_snippet, corrected_snippet, context, preset, status, submitted_at) "
        "VALUES (?, ?, ?, ?, 'pending', ?) RETURNING id",
        [original_snippet, corrected_snippet, context, preset, now],
    )
    try:
        return rs.rows[0][0]
    except Exception:
        return None


def list_suggestions(status: Optional[str] = None) -> List[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return []
    if status:
        rs = client.execute(
            "SELECT id, original_snippet, corrected_snippet, context, preset, status, submitted_at, reviewed_at, reviewer_note "
            "FROM suggestions WHERE status = ? ORDER BY submitted_at DESC",
            [status],
        )
    else:
        rs = client.execute(
            "SELECT id, original_snippet, corrected_snippet, context, preset, status, submitted_at, reviewed_at, reviewer_note "
            "FROM suggestions ORDER BY submitted_at DESC"
        )
    cols = ["id", "original_snippet", "corrected_snippet", "context", "preset", "status", "submitted_at", "reviewed_at", "reviewer_note"]
    return [dict(zip(cols, row)) for row in rs.rows]


def get_suggestion(suggestion_id: int) -> Optional[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return None
    rs = client.execute(
        "SELECT id, original_snippet, corrected_snippet, context, preset, status FROM suggestions WHERE id = ?",
        [suggestion_id],
    )
    if not rs.rows:
        return None
    cols = ["id", "original_snippet", "corrected_snippet", "context", "preset", "status"]
    return dict(zip(cols, rs.rows[0]))


def auto_insert_community_rule(source_pattern: str, target_pattern: str, preset: str, source_suggestion_id: Optional[int]) -> bool:
    """Makes a just-submitted suggestion live immediately, at 'community' trust -
    used only for low-risk presets (phonetic_forward/phonetic_reverse, one call each
    for a phonetic word) where waiting for admin review would be too slow to be
    useful. Never overrides an already-'base' (bulk dictionary) or 'reviewed' entry
    for the same source_pattern - correcting an existing trusted word needs an
    admin's explicit approval; only a genuinely new key goes live immediately."""
    client = _get_client()
    if client is None:
        return False
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    # A real person's submission for this exact typed spelling is a direct correction,
    # not just another option to pick from - it replaces any earlier machine-guessed
    # community row under the same key with a different answer. Never touches a
    # 'base' or 'reviewed' row (that's a different, genuinely-ambiguous case the
    # lookup itself handles by showing both).
    client.execute(
        "DELETE FROM approved_rules WHERE source_pattern = ? AND preset = ? AND trust_level = 'community' AND target_pattern != ?",
        [source_pattern, preset, target_pattern],
    )
    client.execute(
        "INSERT INTO approved_rules (source_pattern, target_pattern, preset, added_at, source_suggestion_id, trust_level) "
        "VALUES (?, ?, ?, ?, ?, 'community') "
        "ON CONFLICT(source_pattern, target_pattern, preset) DO UPDATE SET added_at = excluded.added_at, "
        "source_suggestion_id = excluded.source_suggestion_id "
        "WHERE approved_rules.trust_level = 'community'",
        [source_pattern, target_pattern, preset, now, source_suggestion_id],
    )
    _invalidate_rules_cache()
    _invalidate_phonetic_cache()
    return True


def review_suggestion(suggestion_id: int, approve: bool, reviewer_note: str = "") -> bool:
    """Marks a suggestion approved/rejected. If approved, (re)upserts into approved_rules
    at 'reviewed' trust. If rejected and the preset auto-inserts a 'community'-trust rule
    on submit (phonetic_dictionary), also removes that live-but-unreviewed entry - a
    reject should take a bad word back down, not just mark the suggestion itself."""
    client = _get_client()
    if client is None:
        return False

    suggestion = get_suggestion(suggestion_id)
    if suggestion is None:
        return False

    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    new_status = "approved" if approve else "rejected"
    client.execute(
        "UPDATE suggestions SET status = ?, reviewed_at = ?, reviewer_note = ? WHERE id = ?",
        [new_status, now, reviewer_note, suggestion_id],
    )

    preset = suggestion["preset"] or "alkanz_normal"

    if preset == "phonetic_dictionary":
        # Phonetic words aren't stored under this preset name - they're split into a
        # forward row (normalized English key -> LSD word) and a reverse row (LSD word
        # -> canonical English spelling), under 'phonetic_forward'/'phonetic_reverse'.
        # Approve/reject both together so the two directions never drift apart.
        english = suggestion["original_snippet"]
        lsd = suggestion["corrected_snippet"]
        key = _normalize_phonetic_key(english)
        if approve:
            for src, tgt, p in ((key, lsd, "phonetic_forward"), (lsd, english, "phonetic_reverse")):
                # A reviewed answer for this exact source is authoritative: clear out
                # any other still-unreviewed community guess under the same key so it
                # stops showing as a second "pick" option now that there's a confirmed
                # one. A different BASE/REVIEWED row (a genuine two-answer homophone)
                # is left alone - the lookup shows both of those as real options.
                client.execute(
                    "DELETE FROM approved_rules WHERE source_pattern = ? AND preset = ? AND trust_level = 'community' AND target_pattern != ?",
                    [src, p, tgt],
                )
                client.execute(
                    "INSERT INTO approved_rules (source_pattern, target_pattern, preset, added_at, source_suggestion_id, trust_level) "
                    "VALUES (?, ?, ?, ?, ?, 'reviewed') "
                    "ON CONFLICT(source_pattern, target_pattern, preset) DO UPDATE SET added_at = excluded.added_at, trust_level = 'reviewed', source_suggestion_id = excluded.source_suggestion_id",
                    [src, tgt, p, now, suggestion_id],
                )
        else:
            client.execute(
                "DELETE FROM approved_rules WHERE source_suggestion_id = ? AND preset IN ('phonetic_forward', 'phonetic_reverse') AND trust_level = 'community'",
                [suggestion_id],
            )
        _invalidate_rules_cache()
        _invalidate_phonetic_cache()
        return True

    if approve:
        # These (non-phonetic) rules are always a plain one-pattern-to-one-fix
        # mapping - replace outright rather than allowing a second row, matching
        # this preset family's existing unambiguous-by-design behaviour.
        client.execute(
            "DELETE FROM approved_rules WHERE source_pattern = ? AND preset = ?",
            [suggestion["original_snippet"], preset],
        )
        client.execute(
            "INSERT INTO approved_rules (source_pattern, target_pattern, preset, added_at, source_suggestion_id, trust_level) "
            "VALUES (?, ?, ?, ?, ?, 'reviewed')",
            [suggestion["original_snippet"], suggestion["corrected_snippet"], preset, now, suggestion_id],
        )
        _invalidate_rules_cache()

    return True


def update_suggestion(suggestion_id: int, original_snippet: Optional[str] = None, corrected_snippet: Optional[str] = None) -> bool:
    """Lets an admin fix the submitter's wording before approving it - e.g. a typo in
    the proposed Lisan al-Dawat spelling itself. Only while the suggestion is still
    'pending': review_suggestion() re-reads these columns from the database at
    approve time, so an edit made here is exactly what goes live. Once a suggestion
    is already approved/rejected, editing it here would silently rewrite history
    without touching what's actually in approved_rules, so that's refused."""
    client = _get_client()
    if client is None or (original_snippet is None and corrected_snippet is None):
        return False
    sets, args = [], []
    if original_snippet is not None:
        sets.append("original_snippet = ?")
        args.append(original_snippet)
    if corrected_snippet is not None:
        sets.append("corrected_snippet = ?")
        args.append(corrected_snippet)
    args.append(suggestion_id)
    rs = client.execute(f"UPDATE suggestions SET {', '.join(sets)} WHERE id = ? AND status = 'pending'", args)
    return bool(rs.affected_row_count)


_rules_cache: Dict[str, Any] = {"data": {}, "fetched_at": 0.0}
_RULES_CACHE_TTL_SECONDS = 30


def _invalidate_rules_cache() -> None:
    _rules_cache["fetched_at"] = 0.0


def get_approved_rules(preset: str) -> Dict[str, str]:
    """Returns approved community rules for a preset, cached briefly to avoid a DB hit per conversion request."""
    now = time.time()
    if now - _rules_cache["fetched_at"] < _RULES_CACHE_TTL_SECONDS and preset in _rules_cache["data"]:
        return _rules_cache["data"][preset]

    client = _get_client()
    if client is None:
        return {}

    try:
        rs = client.execute(
            "SELECT source_pattern, target_pattern FROM approved_rules WHERE preset = ?",
            [preset],
        )
        rules = {row[0]: row[1] for row in rs.rows}
    except Exception as e:
        print(f"Error loading approved rules: {e}")
        rules = {}

    _rules_cache["data"][preset] = rules
    _rules_cache["fetched_at"] = now
    return rules


def get_unreviewed_rule_sources(preset: str) -> List[str]:
    """Returns the source_pattern of every approved_rules entry still at 'community'
    trust for a preset - i.e. live but not yet admin-reviewed. Used so the client can
    mark these distinctly from the fully-trusted dictionary/reviewed entries."""
    client = _get_client()
    if client is None:
        return []
    try:
        rs = client.execute(
            "SELECT source_pattern FROM approved_rules WHERE preset = ? AND trust_level = 'community'",
            [preset],
        )
        return [row[0] for row in rs.rows]
    except Exception as e:
        print(f"Error loading unreviewed rules: {e}")
        return []


_phonetic_cache: Dict[str, Dict[str, Any]] = {"data": {}, "fetched_at": {}}
_PHONETIC_CACHE_TTL_SECONDS = 120


def _invalidate_phonetic_cache() -> None:
    # A per-preset timestamp (not one shared across presets): invalidating must
    # force BOTH phonetic_forward and phonetic_reverse to re-fetch, since a single
    # shared timestamp would let fetching one preset "refresh" the other's stale
    # cached data without actually re-querying it.
    _phonetic_cache["fetched_at"] = {}


def get_phonetic_dictionary_bulk(preset: str) -> Dict[str, List[Tuple[str, str]]]:
    """Returns {source_pattern: [(target_pattern, trust_level), ...]} for the full
    phonetic dictionary under a preset ('phonetic_forward' or 'phonetic_reverse') -
    the base 16,758-word dictionary plus any community/reviewed additions, all in
    one place (nothing is shipped to the browser as a static file; the server holds
    the only copy and looks words up itself). Almost every key has exactly one
    entry; a key can have more than one when different Lisan words genuinely share
    a Roman spelling (phonetic_engine.py decides, from the trust levels present,
    whether that's one clear answer or something to show as a pick-list). Cached
    in-process since this can be tens of thousands of rows: invalidated immediately
    on any submission/review so this instance sees its own change right away, and
    expires on its own for other warm instances within PHONETIC_CACHE_TTL_SECONDS."""
    now = time.time()
    fetched_at = _phonetic_cache["fetched_at"].get(preset, 0.0)
    if now - fetched_at < _PHONETIC_CACHE_TTL_SECONDS and preset in _phonetic_cache["data"]:
        return _phonetic_cache["data"][preset]

    client = _get_client()
    if client is None:
        return {}

    try:
        rs = client.execute(
            "SELECT source_pattern, target_pattern, trust_level FROM approved_rules WHERE preset = ?",
            [preset],
        )
        mapping: Dict[str, List[Tuple[str, str]]] = {}
        for row in rs.rows:
            mapping.setdefault(row[0], []).append((row[1], row[2]))
    except Exception as e:
        print(f"Error loading phonetic dictionary ({preset}): {e}")
        mapping = {}

    _phonetic_cache["data"][preset] = mapping
    _phonetic_cache["fetched_at"][preset] = now
    return mapping


def add_handwriting_sample(image_bytes: bytes, image_mime: str, transcription: str, context: str = "") -> Optional[int]:
    client = _get_client()
    if client is None:
        return None
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    rs = client.execute(
        "INSERT INTO handwriting_samples (image_blob, image_mime, transcription, context, status, submitted_at) "
        "VALUES (?, ?, ?, ?, 'pending', ?) RETURNING id",
        [image_bytes, image_mime, transcription, context, now],
    )
    try:
        return rs.rows[0][0]
    except Exception:
        return None


def list_handwriting_samples(status: Optional[str] = None) -> List[Dict[str, Any]]:
    """Metadata only (no image_blob, to keep list responses light)."""
    client = _get_client()
    if client is None:
        return []
    if status:
        rs = client.execute(
            "SELECT id, image_mime, transcription, context, status, submitted_at, reviewed_at, reviewer_note "
            "FROM handwriting_samples WHERE status = ? ORDER BY submitted_at DESC",
            [status],
        )
    else:
        rs = client.execute(
            "SELECT id, image_mime, transcription, context, status, submitted_at, reviewed_at, reviewer_note "
            "FROM handwriting_samples ORDER BY submitted_at DESC"
        )
    cols = ["id", "image_mime", "transcription", "context", "status", "submitted_at", "reviewed_at", "reviewer_note"]
    return [dict(zip(cols, row)) for row in rs.rows]


def get_handwriting_sample_image(sample_id: int) -> Optional[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return None
    rs = client.execute(
        "SELECT image_blob, image_mime FROM handwriting_samples WHERE id = ?",
        [sample_id],
    )
    if not rs.rows:
        return None
    return {"image_blob": rs.rows[0][0], "image_mime": rs.rows[0][1]}


def review_handwriting_sample(sample_id: int, approve: bool, reviewer_note: str = "") -> bool:
    client = _get_client()
    if client is None:
        return False
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    new_status = "approved" if approve else "rejected"
    client.execute(
        "UPDATE handwriting_samples SET status = ?, reviewed_at = ?, reviewer_note = ? WHERE id = ?",
        [new_status, now, reviewer_note, sample_id],
    )
    return True


def log_usage(
    tool: str, bytes_in: int = 0, units: int = 0, unit_label: str = "", user_hash: str = "",
    country: str = "", country_name: str = "", continent: str = "", is_admin: bool = False,
) -> None:
    """Fire-and-forget usage logging for the admin stats page. Never raises --
    a logging failure must never break the actual conversion/export it's
    recording, so any error here is swallowed and printed instead.

    is_admin marks a request as coming from one of the site owner's own known
    devices (see admin_devices below) -- e.g. testing/building the tools, not
    a real community member -- so it can be counted separately and kept out
    of the "distinct people" estimate."""
    client = _get_client()
    if client is None:
        return
    try:
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        client.execute(
            "INSERT INTO usage_events "
            "(tool, bytes_in, units, unit_label, user_hash, country, country_name, continent, is_admin, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [tool, int(bytes_in or 0), int(units or 0), unit_label, user_hash, country, country_name, continent,
             1 if is_admin else 0, now],
        )
    except Exception as e:
        print(f"Usage log failed (non-fatal): {e}")


def get_usage_summary() -> List[Dict[str, Any]]:
    """Per-tool totals for the admin stats page: how many times each tool was
    used, by roughly how many distinct people (a salted, non-reversible hash
    of their IP -- no raw IP is ever stored), how much data they uploaded,
    and how many lines/pages/files were processed.

    unique_users and events exclude activity from the site owner's own known
    devices (see admin_devices / is_admin) so testing/building the tools
    doesn't inflate "distinct people" -- that admin activity is reported
    separately as admin_events/admin_users instead."""
    client = _get_client()
    if client is None:
        return []
    try:
        rs = client.execute("""
            SELECT
                tool,
                COUNT(CASE WHEN is_admin = 0 THEN 1 END) AS events,
                COUNT(DISTINCT CASE WHEN is_admin = 0 THEN NULLIF(user_hash, '') END) AS unique_users,
                COUNT(CASE WHEN is_admin = 1 THEN 1 END) AS admin_events,
                COUNT(DISTINCT CASE WHEN is_admin = 1 THEN NULLIF(user_hash, '') END) AS admin_users,
                COALESCE(SUM(bytes_in), 0) AS total_bytes,
                COALESCE(SUM(units), 0) AS total_units,
                MAX(unit_label) AS unit_label,
                MAX(created_at) AS last_used
            FROM usage_events
            GROUP BY tool
            ORDER BY events DESC
        """)
    except Exception as e:
        print(f"Error loading usage summary: {e}")
        return []
    cols = ["tool", "events", "unique_users", "admin_events", "admin_users",
            "total_bytes", "total_units", "unit_label", "last_used"]
    return [dict(zip(cols, row)) for row in rs.rows]


def get_usage_sessions(gap_minutes: int = 30) -> Dict[str, int]:
    """Per-tool count of usage *sessions*, as a fairer cross-tool comparison
    than raw event counts: Phonetic Typing and Lisanly log one event per
    debounced keystroke pause while the document tools (Document Converter,
    Awraq, Pagination, Office, Double-Tap) log one event per uploaded file,
    so raw events alone makes the typing tools look far more used than they
    really are relative to people -- confirmed directly: Phonetic Typing
    logs ~34 events per session on average, vs 1-4 for the upload-based
    tools, which inflates its raw event count without meaning more people or
    more visits.

    A session is: one person's (user_hash) non-admin events on one tool,
    split into separate sessions wherever the gap between two consecutive
    events exceeds gap_minutes. Computed from the same raw usage_events rows
    get_usage_summary() aggregates -- no separate instrumentation or schema
    change, so it can't drift out of sync with the event log."""
    client = _get_client()
    if client is None:
        return {}
    try:
        rs = client.execute(
            "SELECT tool, user_hash, created_at FROM usage_events "
            "WHERE is_admin = 0 AND user_hash != '' "
            "ORDER BY tool, user_hash, created_at"
        )
    except Exception as e:
        print(f"Error loading usage sessions: {e}")
        return {}

    from datetime import datetime, timezone

    def parse(ts: str) -> datetime:
        return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)

    by_tool_user: Dict[Tuple[str, str], List[datetime]] = {}
    for tool, user_hash, created_at in rs.rows:
        by_tool_user.setdefault((tool, user_hash), []).append(parse(created_at))

    sessions_per_tool: Dict[str, int] = {}
    for (tool, _user_hash), times in by_tool_user.items():
        times.sort()
        sessions = 1
        for i in range(1, len(times)):
            if (times[i] - times[i - 1]).total_seconds() / 60.0 > gap_minutes:
                sessions += 1
        sessions_per_tool[tool] = sessions_per_tool.get(tool, 0) + sessions

    return sessions_per_tool


def get_action_breakdown_all_tools() -> Dict[str, List[Dict[str, Any]]]:
    """Per-(tool, action) breakdown for the Usage Stats admin panel:
    get_usage_summary() only keeps MAX(unit_label) per tool, collapsing a
    tool's distinct action types into one arbitrary label. Most tools only
    ever log one action type so that loses nothing, but a few (e.g. Abjad's
    saves, copies, share cards, arabic checks, number conversions - see
    frontend/js/abjad.js's logUsage calls) log several. This re-queries the
    same usage_events rows grouped by (tool, unit_label) instead, so every
    tool that logs more than one action type gets the same breakdown, not
    just a single special-cased one. Excludes the site owner's own
    registered devices, same reasoning as get_usage_summary()."""
    client = _get_client()
    if client is None:
        return {}
    try:
        rs = client.execute("""
            SELECT
                tool,
                unit_label,
                COUNT(*) AS events,
                COUNT(DISTINCT NULLIF(user_hash, '')) AS unique_users,
                MAX(created_at) AS last_used
            FROM usage_events
            WHERE is_admin = 0
            GROUP BY tool, unit_label
            ORDER BY tool, events DESC
        """)
    except Exception as e:
        print(f"Error loading action breakdown: {e}")
        return {}
    out: Dict[str, List[Dict[str, Any]]] = {}
    for tool, unit_label, events, unique_users, last_used in rs.rows:
        out.setdefault(tool, []).append({
            "unit_label": unit_label, "events": events,
            "unique_users": unique_users, "last_used": last_used,
        })
    return out


def get_usage_by_country() -> List[Dict[str, Any]]:
    """Per-country totals for the 'where in the world' admin view. Excludes
    the site owner's own known devices (see admin_devices) from events/unique_users,
    same as get_usage_summary."""
    client = _get_client()
    if client is None:
        return []
    try:
        rs = client.execute("""
            SELECT
                country,
                MAX(country_name) AS country_name,
                MAX(continent) AS continent,
                COUNT(CASE WHEN is_admin = 0 THEN 1 END) AS events,
                COUNT(DISTINCT CASE WHEN is_admin = 0 THEN NULLIF(user_hash, '') END) AS unique_users
            FROM usage_events
            WHERE country IS NOT NULL AND country != ''
            GROUP BY country
            ORDER BY events DESC
        """)
    except Exception as e:
        print(f"Error loading usage-by-country: {e}")
        return []
    cols = ["country", "country_name", "continent", "events", "unique_users"]
    return [dict(zip(cols, row)) for row in rs.rows]


def get_usage_by_continent() -> List[Dict[str, Any]]:
    """Per-continent totals for the 'where in the world' admin view. Excludes
    the site owner's own known devices (see admin_devices) from events/unique_users,
    same as get_usage_summary."""
    client = _get_client()
    if client is None:
        return []
    try:
        rs = client.execute("""
            SELECT
                continent,
                COUNT(CASE WHEN is_admin = 0 THEN 1 END) AS events,
                COUNT(DISTINCT CASE WHEN is_admin = 0 THEN NULLIF(user_hash, '') END) AS unique_users
            FROM usage_events
            WHERE continent IS NOT NULL AND continent != ''
            GROUP BY continent
            ORDER BY events DESC
        """)
    except Exception as e:
        print(f"Error loading usage-by-continent: {e}")
        return []
    cols = ["continent", "events", "unique_users"]
    return [dict(zip(cols, row)) for row in rs.rows]


def get_top_tool_by_region() -> Dict[str, Dict[str, Any]]:
    """Which tool dominates each country and continent, for the 'where in the
    world' admin view -- confirmed from live data that e.g. India/Pakistan/
    Kenya/Egypt use this almost entirely as a phonetic typing tool while the
    US is almost entirely Lisanly, which is useful for deciding where to
    prioritize development. Excludes the site owner's own registered
    devices, same as get_usage_summary. Returns
    {"countries": {country_code: {"tool", "events", "pct"}}, "continents": {...}}."""
    client = _get_client()
    empty: Dict[str, Dict[str, Any]] = {"countries": {}, "continents": {}}
    if client is None:
        return empty
    try:
        rs = client.execute("""
            SELECT country, continent, tool, COUNT(*) AS events
            FROM usage_events
            WHERE is_admin = 0 AND country IS NOT NULL AND country != ''
            GROUP BY country, continent, tool
        """)
    except Exception as e:
        print(f"Error loading top-tool-by-region: {e}")
        return empty

    country_totals: Dict[str, Dict[str, int]] = {}
    continent_totals: Dict[str, Dict[str, int]] = {}
    for country, continent, tool, events in rs.rows:
        country_totals.setdefault(country, {})
        country_totals[country][tool] = country_totals[country].get(tool, 0) + events
        if continent:
            continent_totals.setdefault(continent, {})
            continent_totals[continent][tool] = continent_totals[continent].get(tool, 0) + events

    def top_tool(totals: Dict[str, Dict[str, int]]) -> Dict[str, Dict[str, Any]]:
        result = {}
        for key, tool_counts in totals.items():
            total = sum(tool_counts.values())
            top, top_events = max(tool_counts.items(), key=lambda kv: kv[1])
            result[key] = {"tool": top, "events": top_events, "pct": round(100 * top_events / total) if total else 0}
        return result

    return {"countries": top_tool(country_totals), "continents": top_tool(continent_totals)}


def register_admin_device(device_hash: str, label: str) -> bool:
    """Marks a hashed device (browser anon_id, see _device_hash in app.py) as
    one of the site owner's own (home laptop, phone, etc.), so usage from it
    is excluded from the 'distinct people' estimate. Deliberately keyed on
    the device, not the network: two different people sharing the same
    Wi-Fi/router have two different anon_ids, so only the registered device
    is affected, not everyone else on that network. Only the salted hash is
    ever stored, never the anon_id itself.

    Also backfills every usage_events row this device already logged (see
    backfill_admin_device_usage) -- now that the device is known to be the
    site owner's own, there's no reason its past testing should stay
    permanently miscounted as a real visitor just because it predates the
    registration."""
    client = _get_client()
    if client is None or not device_hash:
        return False
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    try:
        client.execute(
            "INSERT INTO admin_devices (device_hash, label, added_at) VALUES (?, ?, ?) "
            "ON CONFLICT(device_hash) DO UPDATE SET label = excluded.label",
            [device_hash, label, now],
        )
    except Exception as e:
        print(f"register_admin_device failed: {e}")
        return False
    backfill_admin_device_usage(device_hash)
    return True


def backfill_admin_device_usage(device_hash: str) -> int:
    """Retroactively marks every usage_events row already logged under this
    device's hash as is_admin=1. A device being registered as the site
    owner's own means it always was -- there's no reason its past testing
    (logged before registration, or occasionally right after it, if the
    in-process admin-device cache in app.py hadn't yet refreshed on
    whichever server instance handled that request) should stay counted as
    a real visitor forever. Only flips the flag; never deletes a row.
    Returns how many rows were changed."""
    client = _get_client()
    if client is None or not device_hash:
        return 0
    try:
        rs = client.execute(
            "UPDATE usage_events SET is_admin = 1 WHERE user_hash = ? AND is_admin = 0",
            [device_hash],
        )
        return rs.affected_row_count or 0
    except Exception as e:
        print(f"backfill_admin_device_usage failed: {e}")
        return 0


def list_admin_devices() -> List[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return []
    try:
        rs = client.execute("SELECT device_hash, label, added_at FROM admin_devices ORDER BY added_at DESC")
    except Exception as e:
        print(f"list_admin_devices failed: {e}")
        return []
    cols = ["device_hash", "label", "added_at"]
    return [dict(zip(cols, row)) for row in rs.rows]


def remove_admin_device(device_hash: str) -> bool:
    client = _get_client()
    if client is None or not device_hash:
        return False
    try:
        client.execute("DELETE FROM admin_devices WHERE device_hash = ?", [device_hash])
        return True
    except Exception as e:
        print(f"remove_admin_device failed: {e}")
        return False


def get_admin_device_hashes() -> set:
    """All currently-registered admin device_hashes, for the in-process cache
    in app.py (_is_admin_device) to check incoming requests against."""
    client = _get_client()
    if client is None:
        return set()
    try:
        rs = client.execute("SELECT device_hash FROM admin_devices")
        return {row[0] for row in rs.rows}
    except Exception as e:
        print(f"get_admin_device_hashes failed: {e}")
        return set()


def add_feedback(tool: str, message: str, contact: str = "") -> Optional[int]:
    client = _get_client()
    if client is None:
        return None
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    rs = client.execute(
        "INSERT INTO feedback_submissions (tool, message, contact, status, submitted_at) "
        "VALUES (?, ?, ?, 'new', ?) RETURNING id",
        [tool, message, contact, now],
    )
    try:
        return rs.rows[0][0]
    except Exception:
        return None


def list_feedback(status: Optional[str] = None) -> List[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return []
    if status:
        rs = client.execute(
            "SELECT id, tool, message, contact, status, submitted_at "
            "FROM feedback_submissions WHERE status = ? ORDER BY submitted_at DESC",
            [status],
        )
    else:
        rs = client.execute(
            "SELECT id, tool, message, contact, status, submitted_at "
            "FROM feedback_submissions ORDER BY submitted_at DESC"
        )
    cols = ["id", "tool", "message", "contact", "status", "submitted_at"]
    return [dict(zip(cols, row)) for row in rs.rows]


def update_feedback_status(feedback_id: int, status: str) -> bool:
    client = _get_client()
    if client is None:
        return False
    existing = client.execute("SELECT id FROM feedback_submissions WHERE id = ?", [feedback_id])
    if not existing.rows:
        return False
    client.execute(
        "UPDATE feedback_submissions SET status = ? WHERE id = ?",
        [status, feedback_id],
    )
    return True


def add_mindmap_interest(email: str) -> bool:
    """Records someone's wish to be told if Mind Map ever gets per-user
    accounts/saving (it is guest-only and local-storage-only by design today
    - see frontend/js/mindmap.js). The only email address this whole
    guest-only tool ever stores, and only because the person typed it into
    this one optional box for this one purpose. Silently treats an email
    already on the list as success (UNIQUE constraint), so double-submitting
    isn't an error the person sees."""
    client = _get_client()
    if client is None:
        return False
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    try:
        client.execute(
            "INSERT OR IGNORE INTO mindmap_interest (email, created_at) VALUES (?, ?)",
            [email, now],
        )
        return True
    except Exception as e:
        print(f"add_mindmap_interest failed: {e}")
        return False


def list_mindmap_interest() -> List[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return []
    try:
        rs = client.execute("SELECT email, created_at FROM mindmap_interest ORDER BY created_at DESC")
    except Exception as e:
        print(f"list_mindmap_interest failed: {e}")
        return []
    return [{"email": row[0], "created_at": row[1]} for row in rs.rows]


def log_blob_cleanup(
    deleted_previews: int = 0, deleted_pagination: int = 0, deleted_orphans: int = 0,
    store_bytes: Optional[int] = None, store_count: Optional[int] = None, error: Optional[str] = None,
) -> None:
    """Records one run of the Blob cleanup sweep (/api/awraq/cleanup), whether
    it was the daily Cron or a manual trigger, so the admin dashboard can show
    whether it's actually still running and what the store currently holds --
    rather than that only being checkable by hand against the Vercel
    dashboard. Never raises, same reasoning as log_usage: a logging failure
    here must never break the cleanup it's recording."""
    client = _get_client()
    if client is None:
        return
    try:
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        client.execute(
            "INSERT INTO blob_cleanup_log "
            "(ran_at, deleted_previews, deleted_pagination, deleted_orphans, store_bytes, store_count, error) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            [now, int(deleted_previews or 0), int(deleted_pagination or 0), int(deleted_orphans or 0),
             store_bytes, store_count, error],
        )
    except Exception as e:
        print(f"Blob cleanup log failed (non-fatal): {e}")


def get_latest_blob_cleanup() -> Optional[Dict[str, Any]]:
    """The most recent blob-cleanup run, for the admin dashboard's storage
    health card. None if the sweep has never run (or logging isn't
    configured) rather than a stale/misleading default."""
    client = _get_client()
    if client is None:
        return None
    rs = client.execute(
        "SELECT ran_at, deleted_previews, deleted_pagination, deleted_orphans, store_bytes, store_count, error "
        "FROM blob_cleanup_log ORDER BY ran_at DESC LIMIT 1"
    )
    if not rs.rows:
        return None
    cols = ["ran_at", "deleted_previews", "deleted_pagination", "deleted_orphans", "store_bytes", "store_count", "error"]
    return dict(zip(cols, rs.rows[0]))


def log_error(tool: str, message: str, detail: Optional[str] = None, path: Optional[str] = None) -> None:
    """Records one error/problem for the admin "Tool Health" panel, so a
    runaway failure in any tool shows up there instead of needing someone to
    notice it first. Never raises: a logging failure here must never break
    the request that triggered the error it's trying to record."""
    client = _get_client()
    if client is None:
        return
    try:
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        client.execute(
            "INSERT INTO error_log (tool, path, message, detail, created_at) VALUES (?, ?, ?, ?, ?)",
            [tool, path, str(message)[:2000], (str(detail)[:4000] if detail else None), now],
        )
    except Exception as e:
        print(f"Error log failed (non-fatal): {e}")


def get_recent_errors(tool: Optional[str] = None, unresolved_only: bool = True, limit: int = 300) -> List[Dict[str, Any]]:
    client = _get_client()
    if client is None:
        return []
    conds = []
    args: List[Any] = []
    if tool:
        conds.append("tool = ?")
        args.append(tool)
    if unresolved_only:
        conds.append("resolved = 0")
    where = ("WHERE " + " AND ".join(conds)) if conds else ""
    rs = client.execute(
        f"SELECT id, tool, path, message, detail, created_at, resolved, resolved_at FROM error_log {where} "
        "ORDER BY created_at DESC LIMIT ?",
        args + [limit],
    )
    cols = ["id", "tool", "path", "message", "detail", "created_at", "resolved", "resolved_at"]
    return [dict(zip(cols, row)) for row in rs.rows]


def get_error_counts(unresolved_only: bool = True) -> Dict[str, int]:
    """Unresolved-error count per tool, for a quick-glance grid on the admin panel."""
    client = _get_client()
    if client is None:
        return {}
    where = "WHERE resolved = 0" if unresolved_only else ""
    rs = client.execute(f"SELECT tool, COUNT(*) FROM error_log {where} GROUP BY tool")
    return {row[0]: row[1] for row in rs.rows}


def mark_error_resolved(error_id: int) -> bool:
    client = _get_client()
    if client is None:
        return False
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    try:
        rs = client.execute("UPDATE error_log SET resolved = 1, resolved_at = ? WHERE id = ? AND resolved = 0", [now, error_id])
        return bool(rs.affected_row_count)
    except Exception:
        return False


def mark_all_errors_resolved(tool: Optional[str] = None) -> int:
    client = _get_client()
    if client is None:
        return 0
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    try:
        if tool:
            rs = client.execute("UPDATE error_log SET resolved = 1, resolved_at = ? WHERE resolved = 0 AND tool = ?", [now, tool])
        else:
            rs = client.execute("UPDATE error_log SET resolved = 1, resolved_at = ? WHERE resolved = 0", [now])
        return rs.affected_row_count or 0
    except Exception:
        return 0


def bulk_check_rule_conflicts(preset: str, pairs: List[Tuple[str, str]]) -> Dict[str, Any]:
    """For a batch of (source_pattern, target_pattern) pairs an admin is about
    to upload into approved_rules under one preset (a Converter preset like
    'alkanz_normal', or a Phonetic preset like 'phonetic_forward' - same
    table, same conflict rules either way), splits them into pairs that can
    go straight in (no existing row for that source, or an identical row
    already there) and pairs that collide with an existing, different
    target_pattern for the same source - the second group needs an admin
    decision (see resolve_rule_conflict) rather than a silent overwrite."""
    client = _get_client()
    if client is None:
        return {"new": [], "conflicts": []}
    sources = list({s for s, _ in pairs})
    existing: Dict[str, List[Tuple[str, str]]] = {}
    if sources:
        placeholders = ",".join("?" for _ in sources)
        rs = client.execute(
            f"SELECT source_pattern, target_pattern, trust_level FROM approved_rules "
            f"WHERE preset = ? AND source_pattern IN ({placeholders})",
            [preset] + sources,
        )
        for row in rs.rows:
            existing.setdefault(row[0], []).append((row[1], row[2]))
    new_pairs: List[Tuple[str, str]] = []
    conflicts: List[Dict[str, Any]] = []
    seen = set()
    for source, target in pairs:
        if (source, target) in seen:
            continue
        seen.add((source, target))
        rows = existing.get(source, [])
        if not rows:
            new_pairs.append((source, target))
        elif any(t == target for t, _ in rows):
            continue  # already there verbatim, nothing to do
        else:
            conflicts.append({
                "source_pattern": source, "incoming_target": target,
                "existing": [{"target_pattern": t, "trust_level": lvl} for t, lvl in rows],
            })
    return {"new": new_pairs, "conflicts": conflicts}


def bulk_insert_approved_rules(preset: str, pairs: List[Tuple[str, str]]) -> int:
    client = _get_client()
    if client is None:
        return 0
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    n = 0
    for source, target in pairs:
        try:
            client.execute(
                "INSERT INTO approved_rules (source_pattern, target_pattern, preset, added_at, trust_level) "
                "VALUES (?, ?, ?, ?, 'reviewed') ON CONFLICT(source_pattern, target_pattern, preset) DO NOTHING",
                [source, target, preset, now],
            )
            n += 1
        except Exception:
            pass
    _invalidate_rules_cache()
    _invalidate_phonetic_cache()
    return n


def resolve_rule_conflict(preset: str, source_pattern: str, target_pattern: str, action: str) -> bool:
    """action: 'replace' (delete every other rule for this source+preset, so
    only the uploaded one remains), 'keep_both' (insert the new rule
    alongside the existing one(s) - a genuine second candidate, the normal
    case for Phonetic's ambiguous entries), 'skip' (do nothing)."""
    client = _get_client()
    if client is None:
        return False
    if action not in ("replace", "keep_both", "skip"):
        return False
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if action == "replace":
        client.execute("DELETE FROM approved_rules WHERE source_pattern = ? AND preset = ?", [source_pattern, preset])
    if action in ("replace", "keep_both"):
        client.execute(
            "INSERT INTO approved_rules (source_pattern, target_pattern, preset, added_at, trust_level) "
            "VALUES (?, ?, ?, ?, 'reviewed') ON CONFLICT(source_pattern, target_pattern, preset) DO NOTHING",
            [source_pattern, target_pattern, preset, now],
        )
    _invalidate_rules_cache()
    _invalidate_phonetic_cache()
    return True


def log_lisanly_word_lookups(entries: List[Tuple[str, str, int]]) -> None:
    """Records how often Lisanly's checker flags each (word, issue_type) pair
    - never the surrounding text or any visitor identity, just the word
    itself and how many times it has come up. entries is a list of (word,
    issue_type, count) already aggregated by the caller for one check() call,
    so a single paste with the same misspelling twice counts as 2, not two
    separate round trips. Fire-and-forget, like log_error: never raises, and
    a logging failure must never affect the actual spell-check response."""
    client = _get_client()
    if client is None:
        return
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    for word, issue_type, count in entries:
        try:
            client.execute(
                "INSERT INTO lisanly_word_lookups (word, issue_type, flagged_count, last_seen) "
                "VALUES (?, ?, ?, ?) ON CONFLICT(word, issue_type) DO UPDATE SET "
                "flagged_count = flagged_count + excluded.flagged_count, last_seen = excluded.last_seen",
                [word[:200], issue_type[:50], count, now],
            )
        except Exception as e:
            print(f"log_lisanly_word_lookups failed for {word!r}: {e}")


def get_lisanly_word_report(issue_type: Optional[str] = None, limit: int = 300) -> List[Dict[str, Any]]:
    """Most-flagged Lisanly words, for the admin 'Lisanly Words' panel."""
    client = _get_client()
    if client is None:
        return []
    if issue_type:
        rs = client.execute(
            "SELECT word, issue_type, flagged_count, last_seen FROM lisanly_word_lookups "
            "WHERE issue_type = ? ORDER BY flagged_count DESC LIMIT ?",
            [issue_type, limit],
        )
    else:
        rs = client.execute(
            "SELECT word, issue_type, flagged_count, last_seen FROM lisanly_word_lookups "
            "ORDER BY flagged_count DESC LIMIT ?",
            [limit],
        )
    return [
        {"word": row[0], "issue_type": row[1], "flagged_count": row[2], "last_seen": row[3]}
        for row in rs.rows
    ]


def ping() -> Tuple[bool, Optional[str]]:
    """Cheap connectivity check against this site's own Turso database, for
    the admin "Tool Health" panel's dependency status cards."""
    client = _get_client()
    if client is None:
        return False, "Not configured"
    try:
        client.execute("SELECT 1")
        return True, None
    except Exception as e:
        return False, str(e)


def is_configured() -> bool:
    return bool(TURSO_DATABASE_URL)
