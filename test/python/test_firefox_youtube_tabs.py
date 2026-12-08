#!/usr/bin/env python3
# © 2026 TechnoLibre (http://www.technolibre.ca)
# License AGPL-3.0 or later (http://www.gnu.org/licenses/agpl)
"""scripts/firefox_youtube_tabs.py finds the open YouTube tabs of a
Firefox profile whatever the way Firefox is installed: the usual
install first, then XDG, snap and flatpak when it has no session.

Each test builds a fake home with one profile holding a mozLz4 session
file, and runs the script on it with HOME pointing there."""

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / (
    "firefox_youtube_tabs.py")
_spec = importlib.util.spec_from_file_location("firefox_youtube_tabs", SCRIPT)
fyt = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fyt)

try:
    import lz4.block
except ImportError:
    lz4 = None

SESSION = {
    "windows": [{
        "tabs": [
            {"index": 1, "entries": [{
                "url": "https://www.youtube.com/watch?v=abc",
                "title": "A video",
            }]},
            {"index": 1, "entries": [{
                "url": "https://example.org/", "title": "Not a video",
            }]},
        ],
    }],
}


def ecrire_session(base):
    """A profile under `base` whose recovery file holds SESSION."""
    dossier = Path(base) / "x1y2z3.default" / "sessionstore-backups"
    dossier.mkdir(parents=True)
    corps = lz4.block.compress(json.dumps(SESSION).encode())
    (dossier / "recovery.jsonlz4").write_bytes(b"mozLz40\x00" + corps)


class LesEmplacements(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.home)

    def bases(self, **env):
        env = {"HOME": self.home, **env}
        with mock.patch.dict(os.environ, env, clear=False):
            if "XDG_CONFIG_HOME" not in env:
                os.environ.pop("XDG_CONFIG_HOME", None)
            return fyt._profile_bases()

    def test_every_packaging_is_searched(self):
        h = self.home
        self.assertEqual(
            [
                f"{h}/.mozilla/firefox",
                f"{h}/.config/mozilla/firefox",
                f"{h}/snap/firefox/common/.mozilla/firefox",
                f"{h}/.var/app/org.mozilla.firefox/.mozilla/firefox",
                f"{h}/.var/app/org.mozilla.firefox/config/mozilla/firefox",
            ],
            self.bases(),
        )

    def test_xdg_config_home_is_honoured(self):
        self.assertIn(
            "/autre/config/mozilla/firefox",
            self.bases(XDG_CONFIG_HOME="/autre/config"),
        )


@unittest.skipUnless(lz4, "python3-lz4 is required")
class LeScript(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.home)

    def lancer(self):
        env = dict(os.environ, HOME=self.home)
        env.pop("XDG_CONFIG_HOME", None)
        fait = subprocess.run(
            [sys.executable, str(SCRIPT)], env=env, capture_output=True,
            text=True, check=True,
        )
        return json.loads(fait.stdout)

    def test_each_packaging_yields_its_youtube_tab(self):
        for rel in (
            ".mozilla/firefox",
            ".config/mozilla/firefox",
            "snap/firefox/common/.mozilla/firefox",
            ".var/app/org.mozilla.firefox/.mozilla/firefox",
            ".var/app/org.mozilla.firefox/config/mozilla/firefox",
        ):
            with self.subTest(rel=rel):
                shutil.rmtree(self.home)
                os.mkdir(self.home)
                ecrire_session(os.path.join(self.home, rel))
                self.assertEqual(
                    [{"url": "https://www.youtube.com/watch?v=abc",
                      "title": "A video"}],
                    self.lancer(),
                )

    def test_the_usual_install_wins_snap_is_the_fallback(self):
        """A session under ~/.mozilla/firefox hides the snap's; without
        it, the snap's is read."""
        ecrire_session(os.path.join(
            self.home, "snap/firefox/common/.mozilla/firefox"))
        self.assertEqual(1, len(self.lancer()))
        usuel = os.path.join(self.home, ".mozilla/firefox")
        dossier = Path(usuel) / "a.default" / "sessionstore-backups"
        dossier.mkdir(parents=True)
        corps = lz4.block.compress(json.dumps({"windows": []}).encode())
        (dossier / "recovery.jsonlz4").write_bytes(b"mozLz40\x00" + corps)
        self.assertEqual([], self.lancer())

    def test_an_empty_usual_directory_does_not_hide_snap(self):
        """~/.mozilla/firefox without any session (left by an old
        install) does not stop the search."""
        os.makedirs(os.path.join(self.home, ".mozilla/firefox/vieux"))
        ecrire_session(os.path.join(
            self.home, "snap/firefox/common/.mozilla/firefox"))
        self.assertEqual(1, len(self.lancer()))

    def test_no_profile_is_an_empty_list(self):
        self.assertEqual([], self.lancer())


if __name__ == "__main__":
    unittest.main()
