"""Saved mind maps: who can open, change, share and delete a map."""

import os
import sqlite3
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend import db, mindmap
from backend.app import app

OWNER = {"X-Map-Owner": "o" * 43}
OTHER = {"X-Map-Owner": "x" * 43}
DATA = {"root": {"id": "r", "t": "العلم", "ch": []}}


class SqliteClient:
    """Stands in for Turso, which is SQLite too."""

    def __init__(self):
        self.con = sqlite3.connect(":memory:", check_same_thread=False)

    def execute(self, sql, args=None):
        cur = self.con.execute(sql, args or [])
        self.con.commit()

        class Result:
            rows = cur.fetchall()
            affected_row_count = cur.rowcount
        return Result()


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(db, "_client", SqliteClient())
    monkeypatch.setattr(mindmap, "_schema_ready", False)
    return TestClient(app)


def make(client, headers=OWNER):
    res = client.post("/api/mindmap", json={"title": "Ilm", "data": DATA}, headers=headers)
    assert res.status_code == 200, res.text
    return res.json()["id"]


def test_owner_saves_and_lists(client):
    mid = make(client)
    got = client.get(f"/api/mindmap/{mid}", headers=OWNER).json()
    assert got["data"] == DATA and got["role"] == "owner" and got["rev"] == 1
    assert [m["id"] for m in client.get("/api/mindmap/mine", headers=OWNER).json()["maps"]] == [mid]
    assert client.get("/api/mindmap/mine", headers=OTHER).json()["maps"] == []


def test_private_until_shared_and_again_after(client):
    mid = make(client)
    assert client.get(f"/api/mindmap/{mid}").status_code == 404
    assert client.get(f"/api/mindmap/{mid}", headers=OTHER).status_code == 404
    client.post(f"/api/mindmap/{mid}/share", json={"shared": True}, headers=OWNER)
    seen = client.get(f"/api/mindmap/{mid}").json()
    assert seen["role"] == "viewer" and "edit_key" not in seen
    body = {"title": "x", "data": DATA, "rev": 1}
    assert client.put(f"/api/mindmap/{mid}", json=body).status_code == 403
    assert client.get(f"/api/mindmap/{mid}/versions").status_code == 403
    client.post(f"/api/mindmap/{mid}/share", json={"shared": False}, headers=OWNER)
    assert client.get(f"/api/mindmap/{mid}").status_code == 404


def test_edit_link_edits_only_and_can_be_switched_off(client):
    mid = make(client)
    key = client.post(f"/api/mindmap/{mid}/share", json={"editing": True}, headers=OWNER).json()["edit_key"]
    edit = {"X-Map-Edit": key}
    got = client.get(f"/api/mindmap/{mid}", headers=edit).json()
    assert got["role"] == "editor" and "edit_key" not in got
    assert client.put(f"/api/mindmap/{mid}", json={"title": "New", "data": DATA, "rev": 1}, headers=edit).json()["rev"] == 2
    assert client.delete(f"/api/mindmap/{mid}", headers=edit).status_code == 404
    assert client.post(f"/api/mindmap/{mid}/share", json={"shared": True}, headers=edit).status_code == 404
    client.post(f"/api/mindmap/{mid}/share", json={"editing": False}, headers=OWNER)
    assert client.get(f"/api/mindmap/{mid}", headers=edit).status_code == 404


def test_older_save_is_refused_and_versions_are_kept(client):
    mid = make(client)
    first = {"title": "Two", "data": {"root": {"t": "two"}}, "rev": 1}
    assert client.put(f"/api/mindmap/{mid}", json=first, headers=OWNER).status_code == 200
    assert client.put(f"/api/mindmap/{mid}", json=first, headers=OWNER).status_code == 409
    versions = client.get(f"/api/mindmap/{mid}/versions", headers=OWNER).json()["versions"]
    assert [v["rev"] for v in versions] == [1]
    assert client.get(f"/api/mindmap/{mid}/versions/1", headers=OWNER).json()["data"] == DATA


def test_delete_and_limits(client, monkeypatch):
    mid = make(client)
    assert client.delete(f"/api/mindmap/{mid}", headers=OTHER).status_code == 404
    assert client.delete(f"/api/mindmap/{mid}", headers=OWNER).status_code == 200
    assert client.get(f"/api/mindmap/{mid}", headers=OWNER).status_code == 404
    post = lambda **kw: client.post("/api/mindmap", **kw).status_code
    assert post(json={"title": "", "data": DATA}) == 401
    assert post(json={"title": "", "data": {}}, headers=OWNER) == 400
    monkeypatch.setattr(mindmap, "MAX_MAP_BYTES", 5)
    assert post(json={"title": "", "data": DATA}, headers=OWNER) == 413
    monkeypatch.setattr(mindmap, "MAX_MAP_BYTES", 10**6)
    monkeypatch.setattr(mindmap, "MAX_NEW_MAPS_PER_HOUR", 0)
    assert post(json={"title": "", "data": DATA}, headers=OWNER) == 429


def test_without_database_says_so(monkeypatch):
    monkeypatch.setattr(db, "_client", None)
    monkeypatch.setattr(db, "TURSO_DATABASE_URL", "")
    assert TestClient(app).get("/api/mindmap/mine", headers=OWNER).status_code == 503
