"""
Saved mind maps for /mindmap (frontend/mindmap.html).

A map belongs to the account that made it (backend/maps_accounts.py), and every
request is checked against that. Two things let somebody else in, both off
until the owner turns them on, and both can be turned off again:

- View link: the map's unguessable id, while sharing is on.
- Edit link: the id with a key made for that map, sent back in X-Map-Edit. It
  can change that one map, but not share or delete it.

Neither needs an account. Everyone else gets the same answer as for a map that
does not exist. Every save carries the revision it was based on; a save based
on an older one is refused (409), so two devices never silently overwrite each
other.
"""

import hmac
import json
import re
import secrets
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from backend import db, maps_vault as vault
from backend.maps_accounts import need_user, user_of

router = APIRouter(prefix="/api/mindmap")

MAX_MAP_BYTES = 2_000_000
MAX_MAPS_PER_USER = 300
MAX_NEW_MAPS_PER_HOUR = 60
KEEP_VERSIONS = 20
VERSION_GAP_SECONDS = 600
KEEP_DELETED_SECONDS = 30 * 86400

_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,40}$")
_COLUMNS = ("id", "user_id", "title_box", "data_box", "rev", "shared", "edit_box", "updated_at", "deleted_at")


def _missing() -> HTTPException:
    return HTTPException(status_code=404, detail="This map was not found, or it is no longer shared.")


def _check_map(title: str, data: Any) -> tuple:
    if not isinstance(data, dict) or not isinstance(data.get("root"), dict):
        raise HTTPException(status_code=400, detail="That is not a mind map.")
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    # Broken emoji halves cannot be stored as UTF-8, so they become "?".
    if len(text.encode("utf-8", "replace")) > MAX_MAP_BYTES:
        raise HTTPException(status_code=413, detail="This map is too large to save. Remove some pictures.")
    return (title or "").strip()[:200] or "Untitled map", text


def _boxes(map_id: str, title: str, text: str, rev: Optional[int] = None) -> List[str]:
    place = f"map:{map_id}" if rev is None else f"version:{map_id}:{rev}"
    return [vault.lock(title, place + ":title"), vault.lock(text, place + ":data")]


def _authorized(request: Request, map_id: str, roles: tuple, deleted: bool = False) -> tuple:
    """(row, role) if this caller may do this, or the matching refusal."""
    user = user_of(request)
    if not user and request.headers.get("x-map-user"):
        # The page thinks it is signed in. "Not found" here would look like a deleted map.
        raise HTTPException(status_code=401, detail="You are signed out. Please sign in again.")
    rows = _ID_RE.match(map_id) and vault.client().execute(
        f"SELECT {', '.join(_COLUMNS)} FROM maps WHERE id = ?", [map_id]).rows
    if not rows:
        raise _missing()
    row = dict(zip(_COLUMNS, rows[0]))
    row["edit_key"] = vault.unlock(row["edit_box"], f"map:{map_id}:edit")
    given = request.headers.get("x-map-edit", "")
    if user == row["user_id"]:
        role = "owner"
    elif row["edit_key"] and hmac.compare_digest(given.encode(), row["edit_key"].encode()):
        role = "editor"
    else:
        role = "viewer" if row["shared"] else ""
    if not role or bool(row["deleted_at"]) != deleted:
        raise _missing()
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
def my_maps(request: Request) -> Dict[str, Any]:
    user, client = need_user(request), vault.client()
    old = int(time.time()) - KEEP_DELETED_SECONDS
    client.execute("DELETE FROM versions WHERE map_id IN (SELECT id FROM maps WHERE deleted_at < ?)", [old])
    client.execute("DELETE FROM maps WHERE deleted_at < ?", [old])
    rows = client.execute(
        "SELECT id, title_box, rev, shared, edit_box IS NOT NULL, updated_at, deleted_at FROM maps "
        "WHERE user_id = ? ORDER BY updated_at DESC", [user]).rows
    out: Dict[str, Any] = {"maps": [], "deleted": []}
    for r in rows:
        title = vault.unlock(r[1], f"map:{r[0]}:title")
        if r[6]:
            out["deleted"].append({"id": r[0], "title": title, "deleted_at": r[6]})
        else:
            out["maps"].append({"id": r[0], "title": title, "rev": r[2], "shared": bool(r[3]),
                                "editing": bool(r[4]), "updated_at": r[5]})
    return out


@router.post("")
def create_map(body: MapBody, request: Request) -> Dict[str, Any]:
    user, client = need_user(request), vault.client()
    title, text = _check_map(body.title, body.data)
    now = int(time.time())
    owned, recent = client.execute(
        "SELECT (SELECT COUNT(*) FROM maps WHERE user_id = ? AND deleted_at IS NULL), "
        "(SELECT COUNT(*) FROM maps WHERE user_id = ? AND created_at > ?)", [user, user, now - 3600]).rows[0]
    if owned >= MAX_MAPS_PER_USER:
        raise HTTPException(status_code=409, detail=f"You have {MAX_MAPS_PER_USER} saved maps. Delete one to save a new map.")
    if recent >= MAX_NEW_MAPS_PER_HOUR:
        raise HTTPException(status_code=429, detail="Too many new maps in one hour. Please try again later.")
    map_id = secrets.token_urlsafe(12)
    client.execute(
        "INSERT INTO maps (id, user_id, title_box, data_box, rev, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
        [map_id, user, *_boxes(map_id, title, text), now, now])
    # Counts only, never the map's words, like every other tool here.
    db.log_usage("mindmap", bytes_in=len(text), units=1, unit_label="maps", **vault.usage(request))
    return {"id": map_id, "rev": 1, "updated_at": now}


@router.get("/{map_id}")
def read_map(map_id: str, request: Request) -> Dict[str, Any]:
    row, role = _authorized(request, map_id, ("owner", "editor", "viewer"))
    out = {"id": map_id, "title": vault.unlock(row["title_box"], f"map:{map_id}:title"),
           "data": json.loads(vault.unlock(row["data_box"], f"map:{map_id}:data")),
           "rev": row["rev"], "role": role, "updated_at": row["updated_at"]}
    if role == "owner":
        out.update(shared=bool(row["shared"]), edit_key=row["edit_key"])
    return out


@router.put("/{map_id}")
def save_map(map_id: str, body: MapBody, request: Request) -> Dict[str, Any]:
    row, _ = _authorized(request, map_id, ("owner", "editor"))
    title, text = _check_map(body.title, body.data)
    now = int(time.time())
    conflict = HTTPException(status_code=409, detail="This map was changed somewhere else.")
    if body.rev != row["rev"]:
        raise conflict
    done = vault.client().execute(
        "UPDATE maps SET title_box = ?, data_box = ?, rev = rev + 1, updated_at = ? "
        "WHERE id = ? AND rev = ? AND deleted_at IS NULL",
        [*_boxes(map_id, title, text), now, map_id, body.rev])
    if not done.affected_row_count:
        raise conflict
    _keep_version(row, now)
    return {"rev": body.rev + 1, "updated_at": now}


def _keep_version(row: Dict[str, Any], now: int) -> None:
    """Keeps the state just replaced, at most one every ten minutes. The save
    itself has already gone through, so a failure here must not report it lost."""
    try:
        client, map_id = vault.client(), row["id"]
        last = client.execute("SELECT MAX(saved_at) FROM versions WHERE map_id = ?", [map_id]).rows[0][0]
        if last and now - last < VERSION_GAP_SECONDS:
            return
        title, text = (vault.unlock(row[k + "_box"], f"map:{map_id}:{k}") for k in ("title", "data"))
        client.execute("INSERT OR IGNORE INTO versions (map_id, rev, title_box, data_box, saved_at) VALUES (?, ?, ?, ?, ?)",
                       [map_id, row["rev"], *_boxes(map_id, title, text, row["rev"]), now])
        client.execute(
            "DELETE FROM versions WHERE map_id = ? AND rev NOT IN "
            "(SELECT rev FROM versions WHERE map_id = ? ORDER BY rev DESC LIMIT ?)", [map_id, map_id, KEEP_VERSIONS])
    except Exception as e:
        print(f"Mind map version not kept (non-fatal): {type(e).__name__}")


@router.post("/{map_id}/share")
def share_map(map_id: str, body: ShareBody, request: Request) -> Dict[str, Any]:
    row, _ = _authorized(request, map_id, ("owner",))
    shared = bool(row["shared"]) if body.shared is None else body.shared
    edit_key = row["edit_key"]
    if body.editing is True and not edit_key:
        edit_key = secrets.token_urlsafe(24)
    elif body.editing is False:
        edit_key = None
    vault.client().execute("UPDATE maps SET shared = ?, edit_box = ? WHERE id = ?",
                           [shared, vault.lock(edit_key, f"map:{map_id}:edit"), map_id])
    return {"shared": shared, "edit_key": edit_key}


@router.delete("/{map_id}")
def delete_map(map_id: str, request: Request) -> Dict[str, Any]:
    """Links stop at once. The owner can bring the map back for 30 days, with its links off."""
    _authorized(request, map_id, ("owner",))
    vault.client().execute("UPDATE maps SET deleted_at = ?, shared = 0, edit_box = NULL WHERE id = ?", [int(time.time()), map_id])
    return {"deleted": True}


@router.post("/{map_id}/restore")
def restore_map(map_id: str, request: Request) -> Dict[str, Any]:
    _authorized(request, map_id, ("owner",), deleted=True)
    vault.client().execute("UPDATE maps SET deleted_at = NULL WHERE id = ?", [map_id])
    return {"restored": True}


@router.get("/{map_id}/versions")
def list_versions(map_id: str, request: Request) -> Dict[str, List[Dict[str, Any]]]:
    _authorized(request, map_id, ("owner", "editor"))
    rows = vault.client().execute(
        "SELECT rev, title_box, saved_at FROM versions WHERE map_id = ? ORDER BY rev DESC", [map_id]).rows
    return {"versions": [{"rev": r[0], "title": vault.unlock(r[1], f"version:{map_id}:{r[0]}:title"), "saved_at": r[2]} for r in rows]}


@router.get("/{map_id}/versions/{rev}")
def read_version(map_id: str, rev: int, request: Request) -> Dict[str, Any]:
    _authorized(request, map_id, ("owner", "editor"))
    rows = vault.client().execute("SELECT data_box FROM versions WHERE map_id = ? AND rev = ?", [map_id, rev]).rows
    if not rows:
        raise HTTPException(status_code=404, detail="That earlier version is no longer kept.")
    return {"data": json.loads(vault.unlock(rows[0][0], f"version:{map_id}:{rev}:data"))}
