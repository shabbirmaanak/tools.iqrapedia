"""
Saved mind maps for /mindmap (frontend/mindmap.html).

There are no accounts on this site, so a map is protected by secret keys
instead of a login:

- Owner key: a long random key the browser makes once and sends in the
  X-Map-Owner header. It lists, edits, shares and deletes that person's maps.
  Only its SHA-256 hash is stored, so the database alone cannot open the
  owner's list.
- Edit key: made by the server per map, only once the owner asks for an edit
  link, and sent back in X-Map-Edit. Anyone holding it can change that one map,
  but not share or delete it. The owner can switch it off at any time.
- View link: just the map's unguessable id, and only while sharing is on.

Every save carries the revision it was based on. A save based on an older
revision is refused (409) so two devices never silently overwrite each other.
"""

import hashlib
import hmac
import json
import re
import secrets
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel

from backend import db

router = APIRouter(prefix="/api/mindmap")

MAX_MAP_BYTES = 2_000_000
MAX_MAPS_PER_OWNER = 300
MAX_NEW_MAPS_PER_HOUR = 60  # per network, so new owner keys don't get round it
KEEP_VERSIONS = 20
VERSION_GAP_SECONDS = 600

_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{32,128}$")
_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,40}$")
_schema_ready = False


def describe_caller(request: Request) -> tuple:
    """(salted network hash, usage-log fields) for a visitor. app.py replaces
    this with its own version; importing app.py from here would be circular."""
    return "", {}


def _client():
    """The site's database client, with this tool's tables created on first use."""
    global _schema_ready
    client = db._get_client()
    if client is None:
        raise HTTPException(status_code=503, detail="Saving is not available right now.")
    if not _schema_ready:
        client.execute("""
            CREATE TABLE IF NOT EXISTS mindmaps (
                id TEXT PRIMARY KEY,
                owner_hash TEXT NOT NULL,
                creator_hash TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL,
                data TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                shared INTEGER NOT NULL DEFAULT 0,
                edit_key TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )
        """)
        client.execute("CREATE INDEX IF NOT EXISTS idx_mindmaps_owner ON mindmaps(owner_hash, updated_at)")
        client.execute("CREATE INDEX IF NOT EXISTS idx_mindmaps_creator ON mindmaps(creator_hash, created_at)")
        client.execute("""
            CREATE TABLE IF NOT EXISTS mindmap_versions (
                map_id TEXT NOT NULL,
                rev INTEGER NOT NULL,
                title TEXT NOT NULL,
                data TEXT NOT NULL,
                saved_at INTEGER NOT NULL,
                PRIMARY KEY (map_id, rev)
            )
        """)
        _schema_ready = True
    return client


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def _owner_hash(key: Optional[str], required: bool = True) -> str:
    if key and _KEY_RE.match(key):
        return _hash(key)
    if required:
        raise HTTPException(status_code=401, detail="This browser has no key for saved maps.")
    return ""


def _check_map(title: str, data: Any) -> tuple:
    if not isinstance(data, dict) or not isinstance(data.get("root"), dict):
        raise HTTPException(status_code=400, detail="That is not a mind map.")
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    # Broken emoji halves cannot be stored as UTF-8, so they become "?".
    text = text.encode("utf-8", "replace").decode("utf-8")
    if len(text.encode("utf-8")) > MAX_MAP_BYTES:
        raise HTTPException(status_code=413, detail="This map is too large to save. Remove some pictures.")
    return (title or "").strip()[:200] or "Untitled map", text


def _load(client, map_id: str) -> Dict[str, Any]:
    rows = []
    if _ID_RE.match(map_id):
        rows = client.execute(
            "SELECT id, owner_hash, title, data, rev, shared, edit_key, updated_at FROM mindmaps WHERE id = ?",
            [map_id],
        ).rows
    if not rows:
        raise HTTPException(status_code=404, detail="This map was not found, or it is no longer shared.")
    keys = ("id", "owner_hash", "title", "data", "rev", "shared", "edit_key", "updated_at")
    return dict(zip(keys, rows[0]))


def _role(row: Dict[str, Any], owner_key: Optional[str], edit_key: Optional[str]) -> str:
    owner = _owner_hash(owner_key, required=False)
    if owner and hmac.compare_digest(owner, row["owner_hash"]):
        return "owner"
    if edit_key and row["edit_key"] and hmac.compare_digest(edit_key.encode("utf-8"), row["edit_key"].encode("utf-8")):
        return "editor"
    return "viewer" if row["shared"] else ""


def _authorized(client, map_id: str, owner_key: Optional[str], edit_key: Optional[str], roles: tuple) -> tuple:
    row = _load(client, map_id)
    role = _role(row, owner_key, edit_key)
    if not role:
        # Same answer as a missing map, so an id alone reveals nothing.
        raise HTTPException(status_code=404, detail="This map was not found, or it is no longer shared.")
    if role not in roles:
        raise HTTPException(status_code=403, detail="This link does not allow that.")
    return row, role


class MapBody(BaseModel):
    title: str = ""
    data: Dict[str, Any]
    rev: int = 0


class ShareBody(BaseModel):
    shared: Optional[bool] = None
    editing: Optional[bool] = None


@router.get("/mine")
def my_maps(x_map_owner: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    owner = _owner_hash(x_map_owner)
    rows = _client().execute(
        "SELECT id, title, rev, shared, edit_key IS NOT NULL, updated_at FROM mindmaps "
        "WHERE owner_hash = ? ORDER BY updated_at DESC",
        [owner],
    ).rows
    return {"maps": [
        {"id": r[0], "title": r[1], "rev": r[2], "shared": bool(r[3]), "editing": bool(r[4]), "updated_at": r[5]}
        for r in rows
    ]}


@router.post("")
def create_map(body: MapBody, request: Request, x_map_owner: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    owner = _owner_hash(x_map_owner)
    title, text = _check_map(body.title, body.data)
    client = _client()
    now = int(time.time())
    network_hash, usage = describe_caller(request)
    owned, recent = client.execute(
        "SELECT (SELECT COUNT(*) FROM mindmaps WHERE owner_hash = ?), "
        "(SELECT COUNT(*) FROM mindmaps WHERE creator_hash = ? AND created_at > ?)",
        [owner, network_hash, now - 3600],
    ).rows[0]
    if owned >= MAX_MAPS_PER_OWNER:
        raise HTTPException(status_code=409, detail=f"You have {MAX_MAPS_PER_OWNER} saved maps. Delete one to save a new map.")
    if recent >= MAX_NEW_MAPS_PER_HOUR:
        raise HTTPException(status_code=429, detail="Too many new maps in one hour. Please try again later.")
    map_id = secrets.token_urlsafe(12)
    client.execute(
        "INSERT INTO mindmaps (id, owner_hash, creator_hash, title, data, rev, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        [map_id, owner, network_hash, title, text, now, now],
    )
    # Counts only, never the map's words, like every other tool here.
    db.log_usage("mindmap", bytes_in=len(text), units=1, unit_label="maps", **usage)
    return {"id": map_id, "rev": 1, "updated_at": now}


@router.get("/{map_id}")
def read_map(map_id: str, x_map_owner: Optional[str] = Header(default=None),
             x_map_edit: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    row, role = _authorized(_client(), map_id, x_map_owner, x_map_edit, ("owner", "editor", "viewer"))
    out = {"id": row["id"], "title": row["title"], "data": json.loads(row["data"]), "rev": row["rev"],
           "role": role, "updated_at": row["updated_at"]}
    if role == "owner":
        out.update(shared=bool(row["shared"]), edit_key=row["edit_key"])
    return out


@router.put("/{map_id}")
def save_map(map_id: str, body: MapBody, x_map_owner: Optional[str] = Header(default=None),
             x_map_edit: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    client = _client()
    row, _ = _authorized(client, map_id, x_map_owner, x_map_edit, ("owner", "editor"))
    title, text = _check_map(body.title, body.data)
    now = int(time.time())
    conflict = HTTPException(status_code=409, detail="This map was changed somewhere else.")
    if body.rev != row["rev"]:
        raise conflict
    done = client.execute(
        "UPDATE mindmaps SET title = ?, data = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?",
        [title, text, now, map_id, body.rev],
    )
    if not done.affected_row_count:
        raise conflict
    _keep_version(client, row, now)
    return {"rev": body.rev + 1, "updated_at": now}


def _keep_version(client, row: Dict[str, Any], now: int) -> None:
    """Keeps the state just replaced, at most one every ten minutes. The save
    itself has already gone through, so a failure here must not report it lost."""
    try:
        last = client.execute("SELECT MAX(saved_at) FROM mindmap_versions WHERE map_id = ?", [row["id"]]).rows[0][0]
        if last and now - last < VERSION_GAP_SECONDS:
            return
        client.execute(
            "INSERT OR IGNORE INTO mindmap_versions (map_id, rev, title, data, saved_at) VALUES (?, ?, ?, ?, ?)",
            [row["id"], row["rev"], row["title"], row["data"], now],
        )
        client.execute(
            "DELETE FROM mindmap_versions WHERE map_id = ? AND rev NOT IN "
            "(SELECT rev FROM mindmap_versions WHERE map_id = ? ORDER BY rev DESC LIMIT ?)",
            [row["id"], row["id"], KEEP_VERSIONS],
        )
    except Exception as e:
        print(f"Mind map version not kept (non-fatal): {e}")


@router.post("/{map_id}/share")
def share_map(map_id: str, body: ShareBody, x_map_owner: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    client = _client()
    row, _ = _authorized(client, map_id, x_map_owner, None, ("owner",))
    shared = bool(row["shared"]) if body.shared is None else body.shared
    edit_key = row["edit_key"]
    if body.editing is True and not edit_key:
        edit_key = secrets.token_urlsafe(24)
    elif body.editing is False:
        edit_key = None
    client.execute("UPDATE mindmaps SET shared = ?, edit_key = ? WHERE id = ?", [shared, edit_key, map_id])
    return {"shared": shared, "edit_key": edit_key}


@router.delete("/{map_id}")
def delete_map(map_id: str, x_map_owner: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    client = _client()
    _authorized(client, map_id, x_map_owner, None, ("owner",))
    client.execute("DELETE FROM mindmaps WHERE id = ?", [map_id])
    client.execute("DELETE FROM mindmap_versions WHERE map_id = ?", [map_id])
    return {"deleted": True}


@router.get("/{map_id}/versions")
def list_versions(map_id: str, x_map_owner: Optional[str] = Header(default=None),
                  x_map_edit: Optional[str] = Header(default=None)) -> Dict[str, List[Dict[str, Any]]]:
    client = _client()
    _authorized(client, map_id, x_map_owner, x_map_edit, ("owner", "editor"))
    rows = client.execute(
        "SELECT rev, title, saved_at FROM mindmap_versions WHERE map_id = ? ORDER BY rev DESC", [map_id]).rows
    return {"versions": [{"rev": r[0], "title": r[1], "saved_at": r[2]} for r in rows]}


@router.get("/{map_id}/versions/{rev}")
def read_version(map_id: str, rev: int, x_map_owner: Optional[str] = Header(default=None),
                 x_map_edit: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    client = _client()
    _authorized(client, map_id, x_map_owner, x_map_edit, ("owner", "editor"))
    rows = client.execute(
        "SELECT data FROM mindmap_versions WHERE map_id = ? AND rev = ?", [map_id, rev]).rows
    if not rows:
        raise HTTPException(status_code=404, detail="That earlier version is no longer kept.")
    return {"data": json.loads(rows[0][0])}
