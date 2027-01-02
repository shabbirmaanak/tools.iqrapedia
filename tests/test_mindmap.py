"""Mind map accounts: who can sign in, and who can open, change, share and delete a map."""

import base64
import os
import sqlite3
import sys

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend import maps_accounts, maps_vault, mindmap
from backend.app import app

SITE = "https://maps.test"
DATA = {"root": {"id": "r", "t": "العلم secret-words", "ch": []}}
MAPS = "/api/mindmap"
ACCOUNT = "/api/mindmap/account"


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
def base(monkeypatch):
    """The accounts database, with sent codes collected in base.mail."""
    base = SqliteClient()
    base.mail = {}
    monkeypatch.setattr(maps_vault, "_client", base)
    monkeypatch.setattr(maps_vault, "_schema_ready", False)
    monkeypatch.setattr(maps_accounts, "send_code", base.mail.__setitem__)
    for name, value in {"MAPS_KEY": base64.b64encode(b"k" * 32).decode(), "RESEND_API_KEY": "test",
                        "MAPS_MAIL_FROM": "maps@maps.test", "GOOGLE_CLIENT_ID": "our-app"}.items():
        monkeypatch.setenv(name, value)
    return base


def browser(agent="Mozilla/5.0 (Windows NT 10.0) Chrome/130"):
    return TestClient(app, base_url=SITE, headers={"Origin": SITE, "User-Agent": agent})


def person(base, email, **more):
    b = browser(**more)
    assert b.post(ACCOUNT + "/code", json={"email": email}).status_code == 200
    res = b.post(ACCOUNT + "/verify", json={"email": email, "code": base.mail[email.strip().lower()]})
    assert res.status_code == 200, res.text
    b.uid = res.json()["user"]["id"]
    return b


@pytest.fixture
def amina(base):
    return person(base, "amina@example.com")


@pytest.fixture
def bilal(base):
    return person(base, "bilal@example.com")


def make(b):
    res = b.post(MAPS, json={"title": "Ilm", "data": DATA})
    assert res.status_code == 200, res.text
    return res.json()["id"]


def ids(b):
    return [m["id"] for m in b.get(MAPS + "/mine").json()["maps"]]


# ---------- maps ----------

def test_laptop_to_phone(base, amina):
    mid = make(amina)
    phone = person(base, "Amina@Example.com ", agent="Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile")
    assert ids(phone) == [mid]
    got = phone.get(f"{MAPS}/{mid}").json()
    assert got["data"] == DATA and got["role"] == "owner"
    assert phone.put(f"{MAPS}/{mid}", json={"title": "Two", "data": DATA, "rev": 1}).json()["rev"] == 2
    assert amina.get(f"{MAPS}/{mid}").json()["title"] == "Two"


def test_another_person_can_do_nothing_with_a_private_map(amina, bilal):
    mid = make(amina)
    amina.put(f"{MAPS}/{mid}", json={"title": "Two", "data": DATA, "rev": 1})
    missing = "zzzzzzzzzzzzzzzz"
    for who in (bilal, browser()):
        for method, path, body in [("GET", "", None), ("PUT", "", {"title": "x", "data": DATA, "rev": 2}), ("DELETE", "", None),
                                   ("POST", "/share", {"shared": True}), ("POST", "/restore", None), ("GET", "/versions", None),
                                   ("GET", "/versions/1", None)]:
            mine, none = (who.request(method, f"{MAPS}/{i}{path}", json=body) for i in (mid, missing))
            assert (mine.status_code, mine.json()) == (none.status_code, none.json())  # and it does not even say the map exists
            assert mine.status_code == 404, (method, path)
    assert ids(bilal) == [] and bilal.get(ACCOUNT + "/download").json() == {"maps": []}
    assert browser().get(MAPS + "/mine").status_code == 401
    assert browser().post(MAPS, json={"title": "", "data": DATA}).status_code == 401
    assert amina.get(f"{MAPS}/{mid}").json()["title"] == "Two"


def test_view_link(amina, bilal):
    mid = make(amina)
    amina.post(f"{MAPS}/{mid}/share", json={"shared": True})
    for who in (bilal, browser()):
        seen = who.get(f"{MAPS}/{mid}").json()
        assert seen["role"] == "viewer" and "edit_key" not in seen and "shared" not in seen
        assert who.put(f"{MAPS}/{mid}", json={"title": "x", "data": DATA, "rev": 1}).status_code == 403
        assert who.get(f"{MAPS}/{mid}/versions").status_code == 403
        assert who.delete(f"{MAPS}/{mid}").status_code == 403
    amina.post(f"{MAPS}/{mid}/share", json={"shared": False})
    assert browser().get(f"{MAPS}/{mid}").status_code == 404


def test_edit_link_edits_only_and_can_be_switched_off(amina):
    mid, guest = make(amina), browser()
    key = {"X-Map-Edit": amina.post(f"{MAPS}/{mid}/share", json={"editing": True}).json()["edit_key"]}
    got = guest.get(f"{MAPS}/{mid}", headers=key).json()
    assert got["role"] == "editor" and "edit_key" not in got
    assert guest.put(f"{MAPS}/{mid}", json={"title": "New", "data": DATA, "rev": 1}, headers=key).json()["rev"] == 2
    assert guest.delete(f"{MAPS}/{mid}", headers=key).status_code == 403
    assert guest.post(f"{MAPS}/{mid}/share", json={"shared": True}, headers=key).status_code == 403
    amina.post(f"{MAPS}/{mid}/share", json={"editing": False})
    assert guest.get(f"{MAPS}/{mid}", headers=key).status_code == 404


def test_older_save_is_refused_and_versions_are_kept(amina):
    mid = make(amina)
    first = {"title": "Two", "data": {"root": {"t": "two"}}, "rev": 1}
    assert amina.put(f"{MAPS}/{mid}", json=first).status_code == 200
    assert amina.put(f"{MAPS}/{mid}", json=first).status_code == 409
    assert [(v["rev"], v["title"]) for v in amina.get(f"{MAPS}/{mid}/versions").json()["versions"]] == [(1, "Ilm")]
    assert amina.get(f"{MAPS}/{mid}/versions/1").json()["data"] == DATA


def test_deleted_map_can_come_back_for_30_days(base, amina):
    mid = make(amina)
    amina.post(f"{MAPS}/{mid}/share", json={"shared": True})
    assert amina.delete(f"{MAPS}/{mid}").status_code == 200
    assert browser().get(f"{MAPS}/{mid}").status_code == 404 and amina.get(f"{MAPS}/{mid}").status_code == 404
    assert [m["id"] for m in amina.get(MAPS + "/mine").json()["deleted"]] == [mid]
    assert amina.post(f"{MAPS}/{mid}/restore").status_code == 200
    assert ids(amina) == [mid] and browser().get(f"{MAPS}/{mid}").status_code == 404  # back, but no longer shared
    amina.delete(f"{MAPS}/{mid}")
    base.execute("UPDATE maps SET deleted_at = deleted_at - 31 * 86400")
    assert amina.get(MAPS + "/mine").json()["deleted"] == []
    assert base.execute("SELECT COUNT(*) FROM maps").rows == [(0,)]


def test_limits(amina, monkeypatch):
    post = lambda data: amina.post(MAPS, json={"title": "", "data": data}).status_code
    assert post({}) == 400
    monkeypatch.setattr(mindmap, "MAX_MAP_BYTES", 5)
    assert post(DATA) == 413
    monkeypatch.setattr(mindmap, "MAX_MAP_BYTES", 10**6)
    monkeypatch.setattr(mindmap, "MAX_NEW_MAPS_PER_HOUR", 0)
    assert post(DATA) == 429


# ---------- what is stored ----------

def test_database_holds_nothing_readable(base, amina):
    mid = make(amina)
    amina.put(f"{MAPS}/{mid}", json={"title": "Ilm two", "data": DATA, "rev": 1})
    key = amina.post(f"{MAPS}/{mid}/share", json={"editing": True}).json()["edit_key"]
    dump = "\n".join(base.con.iterdump())
    for secret in ("Ilm", "secret-words", "العلم", "amina", "example.com", key, amina.cookies[maps_accounts.COOKIE], base.mail["amina@example.com"] + "'"):
        assert secret not in dump, secret


def test_a_box_only_opens_where_it_belongs(base, amina, bilal):
    mine, theirs = make(amina), make(bilal)
    base.execute("UPDATE maps SET data_box = (SELECT data_box FROM maps WHERE id = ?) WHERE id = ?", [mine, theirs])
    assert bilal.get(f"{MAPS}/{theirs}").status_code == 500


# ---------- signing in ----------

def test_code_tries_age_and_single_use(base):
    b, email = browser(), "c@example.com"
    ask = lambda: b.post(ACCOUNT + "/code", json={"email": email})
    use = lambda code: b.post(ACCOUNT + "/verify", json={"email": email, "code": code}).status_code
    ask()
    first = base.mail[email]
    wrong = "000000" if first != "000000" else "111111"
    assert [use(wrong) for _ in range(5)] == [401] * 5
    assert use(first) == 401  # five tries used up
    ask()
    second = base.mail[email]
    if second != first:
        assert use(first) == 401
    assert browser().post(ACCOUNT + "/verify", json={"email": "d@example.com", "code": second}).status_code == 401
    assert use(f" {second[:3]} {second[3:]} ") == 200
    assert use(second) == 401
    ask()
    base.execute("UPDATE codes SET created_at = created_at - 601")
    assert use(base.mail[email]) == 401
    ask(), ask()
    assert ask().status_code == 429


def test_bad_addresses(base):
    for email in ("", "a@b", "a b@c.com", "a@b.com, c@d.com", "a@b.com\nBcc: x@y.com"):
        assert browser().post(ACCOUNT + "/code", json={"email": email}).status_code == 400
    assert base.mail == {}


def google(monkeypatch, **facts):
    monkeypatch.setattr(maps_accounts, "read_google", lambda c: {"sub": "1", "email_verified": True, **facts})
    return browser().post(ACCOUNT + "/google", json={"credential": "x"})


def test_google_joins_the_same_email_but_only_when_google_can_vouch(base, monkeypatch):
    b = person(base, "e@gmail.com")
    assert google(monkeypatch, email="E@gmail.com", name="E").json()["user"]["id"] == b.uid
    assert google(monkeypatch, email="new@gmail.com").json()["user"]["id"] == b.uid  # same Google account, new address
    person(base, "f@example.com")
    assert google(monkeypatch, sub="2", email="f@example.com").status_code == 403
    assert google(monkeypatch, sub="3", email="g@gmail.com", email_verified=False).status_code == 403


def test_google_note_must_be_signed_by_google_for_us_and_fresh(base, monkeypatch):
    import jwt
    import time
    from cryptography.hazmat.primitives.asymmetric import rsa
    right, other = (rsa.generate_private_key(65537, 2048) for _ in range(2))

    class Keys:
        def get_signing_key_from_jwt(self, note):
            return type("K", (), {"key": right.public_key()})
    monkeypatch.setattr(maps_accounts, "_google_keys", Keys())
    good = {"iss": "https://accounts.google.com", "aud": "our-app", "sub": "9", "exp": int(time.time()) + 600}
    assert maps_accounts.read_google(jwt.encode(good, right, "RS256"))["sub"] == "9"
    for note in (jwt.encode(good, other, "RS256"), jwt.encode({**good, "aud": "else"}, right, "RS256"),
                 jwt.encode({**good, "iss": "https://evil.test"}, right, "RS256"),
                 jwt.encode({**good, "exp": int(time.time()) - 60}, right, "RS256"),
                 jwt.encode(good, "k" * 32, "HS256"), jwt.encode(good, None, "none"), "junk"):
        with pytest.raises(HTTPException) as e:
            maps_accounts.read_google(note)
        assert e.value.status_code == 401


# ---------- devices and leaving ----------

def test_cookie_and_other_websites(base, amina):
    b = browser()
    b.post(ACCOUNT + "/code", json={"email": "a@example.com"})
    code = base.mail["a@example.com"]
    evil = {"Origin": "https://evil.test"}
    assert b.post(ACCOUNT + "/verify", json={"email": "a@example.com", "code": code}, headers=evil).status_code == 403
    res = b.post(ACCOUNT + "/verify", json={"email": "a@example.com", "code": code, "shared": True})
    cookie = res.headers["set-cookie"].lower()
    assert all(x in cookie for x in ("__host-maps=", "httponly", "secure", "samesite=strict")) and "max-age" not in cookie
    make(amina)
    assert amina.get(MAPS + "/mine", headers=evil).status_code == 401
    assert amina.post(MAPS, json={"title": "", "data": DATA}, headers=evil).status_code == 401
    assert amina.delete(ACCOUNT, headers=evil).status_code == 401
    silent = TestClient(app, base_url=SITE, cookies=amina.cookies)
    assert silent.post(MAPS, json={"title": "", "data": DATA}).status_code == 401  # a write must say where it comes from


def test_a_page_showing_someone_else_cannot_save_here(amina, bilal):
    stale = {"X-Map-User": bilal.uid}
    assert amina.post(MAPS, json={"title": "", "data": DATA}, headers=stale).status_code == 401
    assert ids(amina) == []
    for i in (make(amina), "zzzzzzzzzzzzzzzz"):  # signed out, not "deleted", and the same for a map that never was
        assert browser().put(f"{MAPS}/{i}", json={"title": "", "data": DATA, "rev": 1}, headers=stale).status_code == 401


def test_devices_and_sign_out(base, amina, bilal):
    phone = person(base, "amina@example.com", agent="Mozilla/5.0 (iPhone) Safari/604")
    listed = amina.get(ACCOUNT + "/devices").json()["devices"]
    assert {(d["device"], d["here"]) for d in listed} == {("Chrome on Windows", True), ("Safari on iPhone", False)}
    other = next(d["id"] for d in listed if not d["here"])
    bilal.delete(f"{ACCOUNT}/devices/{other}")
    assert phone.get(MAPS + "/mine").status_code == 200  # nobody else can sign you out
    amina.delete(f"{ACCOUNT}/devices/{other}")
    assert phone.get(MAPS + "/mine").status_code == 401
    third = person(base, "amina@example.com")
    amina.delete(ACCOUNT + "/devices/others")
    assert third.get(MAPS + "/mine").status_code == 401 and amina.get(MAPS + "/mine").status_code == 200
    copied = amina.cookies[maps_accounts.COOKIE]
    amina.post(ACCOUNT + "/sign-out")
    assert browser().get(MAPS + "/mine", headers={"Cookie": f"{maps_accounts.COOKIE}={copied}"}).status_code == 401


def test_old_session_ends(base, amina):
    base.execute("UPDATE sessions SET expires_at = 1")
    assert amina.get(MAPS + "/mine").status_code == 401 and amina.get(ACCOUNT).json()["user"] is None


def test_delete_account_removes_everything_of_theirs_only(base, amina, bilal):
    mid, kept = make(amina), make(bilal)
    amina.put(f"{MAPS}/{mid}", json={"title": "Two", "data": DATA, "rev": 1})
    assert [m["root"] for m in amina.get(ACCOUNT + "/download").json()["maps"]] == [DATA["root"]]
    assert amina.delete(ACCOUNT).status_code == 200
    counts = [base.execute(f"SELECT COUNT(*) FROM {t}").rows[0][0] for t in ("users", "sessions", "maps", "versions")]
    assert counts == [1, 1, 1, 0]
    assert ids(bilal) == [kept] and amina.get(MAPS + "/mine").status_code == 401


def test_without_setup_says_so(monkeypatch):
    for name in ("MAPS_DB_URL", "MAPS_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(maps_vault, "_client", None)
    b = browser()
    assert b.get(ACCOUNT).json() == {"user": None, "google": None, "email": False}
    assert b.post(ACCOUNT + "/code", json={"email": "a@example.com"}).status_code == 503
    assert b.get(MAPS + "/abcdefghijkl").status_code == 503
