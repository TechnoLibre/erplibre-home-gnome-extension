#!/usr/bin/env python3
"""Extract YouTube URLs from every open tab of every running Firefox
profile.

Reads `sessionstore-backups/recovery.jsonlz4` under each profile of
the first install that has a session, tried in the order of
PROFILE_BASES (usual install, XDG, snap, flatpak), and
prints a JSON array of `{"url": str, "title": str}` to stdout. Used
by the ERPLibre Home GNOME extension's prefs Film page to bulk
import the user's currently-open YouTube videos.

Requires `python3-lz4` (Debian / Ubuntu) for the mozLz4 decompression.
"""

from __future__ import annotations

import glob
import json
import os
import re
import sys


YT_RE = re.compile(
    r"(?:youtube\.com/watch\?|youtu\.be/|youtube\.com/shorts/|"
    r"music\.youtube\.com/watch\?)",
    re.IGNORECASE,
)


# The directories that hold Firefox profiles, one per way Firefox is
# installed, in the order they are tried: a profile directory sits
# under one of them, `<base>/<profile>/`.
PROFILE_BASES = (
    # The usual install (distribution package or Mozilla's tarball).
    ".mozilla/firefox",
    # The same, at the XDG location ($XDG_CONFIG_HOME/mozilla/firefox).
    None,
    # Snap, Ubuntu's default Firefox: the snap's own home.
    "snap/firefox/common/.mozilla/firefox",
    # Flatpak, legacy then XDG layout of the sandbox.
    ".var/app/org.mozilla.firefox/.mozilla/firefox",
    ".var/app/org.mozilla.firefox/config/mozilla/firefox",
)


def _profile_bases() -> list[str]:
    """The PROFILE_BASES under the user's home, in order, None standing
    for $XDG_CONFIG_HOME/mozilla/firefox (~/.config when unset); each
    path once, whether or not it exists."""
    home = os.path.expanduser("~")
    config = os.environ.get("XDG_CONFIG_HOME") or os.path.join(
        home, ".config")
    bases = []
    for rel in PROFILE_BASES:
        path = (os.path.join(config, "mozilla", "firefox") if rel is None
                else os.path.join(home, rel))
        if path not in bases:
            bases.append(path)
    return bases


def _session_files(base: str) -> list[str]:
    """The session files of every profile under `base`: the running
    session (`recovery.jsonlz4`), its backup, then `sessionstore.jsonlz4`,
    written only at a clean shutdown."""
    paths = []
    for rel in (
        ("sessionstore-backups", "recovery.jsonlz4"),
        ("sessionstore-backups", "recovery.baklz4"),
        ("sessionstore.jsonlz4",),
    ):
        paths += glob.glob(os.path.join(base, "*", *rel))
    return paths


def _find_recovery_files() -> list[str]:
    """The session files of the first base of _profile_bases that has
    any: the usual install first, snap or flatpak only when it has none.
    [] when no base has a session."""
    for base in _profile_bases():
        paths = _session_files(base)
        if paths:
            return paths
    return []


def _decompress_mozlz4(path: str) -> bytes:
    import lz4.block  # type: ignore
    with open(path, "rb") as f:
        magic = f.read(8)
        if magic != b"mozLz40\x00":
            raise ValueError(f"{path}: not a mozLz4 file")
        return lz4.block.decompress(f.read())


def _walk_session(session: dict) -> list[dict]:
    out = []
    for win in session.get("windows", []) or []:
        for tab in win.get("tabs", []) or []:
            entries = tab.get("entries", []) or []
            if not entries:
                continue
            # The current entry is at `index - 1` (1-based).
            idx = max(0, (tab.get("index", 1) or 1) - 1)
            entry = entries[min(idx, len(entries) - 1)]
            url = entry.get("url", "") or ""
            title = entry.get("title", "") or ""
            if not url or not YT_RE.search(url):
                continue
            out.append({"url": url, "title": title})
    return out


def main() -> int:
    try:
        import lz4.block  # noqa: F401
    except ImportError:
        sys.stderr.write(
            "python3-lz4 not installed — sudo apt install python3-lz4\n")
        print("[]")
        return 2

    seen_urls = set()
    out = []
    for path in _find_recovery_files():
        try:
            data = _decompress_mozlz4(path)
            session = json.loads(data)
        except Exception as e:
            sys.stderr.write(f"skip {path}: {e}\n")
            continue
        for entry in _walk_session(session):
            if entry["url"] in seen_urls:
                continue
            seen_urls.add(entry["url"])
            out.append(entry)
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
