"""Release checks for a portable installation. Only use disposable profiles."""
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest

from test_sync import ROOT, sync


class PublicTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.home = self.base / 'user'
        self.home.mkdir()
        self.external = self.base / 'workshop'
        self.external.mkdir()

    def reject(self, name):
        for apply in (False, True):
            with self.assertRaises(ValueError):
                sync.run(self.home, apply, [{'path': str(self.external), 'skills': [name]}])
            self.assertFalse((self.home / '.codex/AGENTS.md').exists())

    def test_only_simple_skill_names(self):
        for name in ('', '.', '..', '../other', '/tmp/other', 'foo/bar', r'foo\bar',
                     r'C:\other', 'C:other', 'nul', 'com1', 'one.', 'two ', 'x:y', None):
            with self.subTest(name=name):
                self.reject(name)

    def test_external_skill_cannot_shadow_included_skill(self):
        folder = self.external / 'release-audit'
        folder.mkdir()
        (folder / 'SKILL.md').write_text('untrusted', encoding='utf8')
        self.reject(folder.name)

    def link(self, path, target):
        try:
            path.symlink_to(target, target_is_directory=target.is_dir())
        except OSError:
            if sys.platform != 'win32' or not target.is_dir():
                raise
            # A directory junction does not require Windows developer mode.
            import _winapi
            _winapi.CreateJunction(str(target), str(path))
            self.addCleanup(path.rmdir)

    def test_linked_destination_rejected_before_any_install(self):
        self.link(self.home / '.claude', self.external)
        with self.assertRaises(ValueError):
            sync.run(self.home, True)
        self.assertFalse((self.home / '.ai-dev-workflow').exists())
        self.assertFalse(list(self.external.iterdir()))

    def test_linked_source_rejected(self):
        other = self.base / 'other'
        other.mkdir()
        (other / 'SKILL.md').write_text('private', encoding='utf8')
        self.link(self.external / 'linked', other)
        self.reject('linked')

    def test_linked_backup_rejected_before_replacement(self):
        root = self.home / '.ai-dev-workflow'
        root.mkdir()
        self.link(root / 'backups', self.external)
        old = root / 'CATALOG-INDEX.md'
        old.write_bytes(b'keep')
        with self.assertRaises(ValueError):
            sync.run(self.home, True)
        self.assertEqual(old.read_bytes(), b'keep')
        self.assertFalse((self.home / '.codex').exists())

    def test_hardlinked_file_rejected(self):
        target = self.home / '.codex/AGENTS.md'
        target.parent.mkdir()
        original = self.external / 'original'
        original.write_bytes(b'private')
        target.hardlink_to(original)
        with self.assertRaises(ValueError):
            sync.run(self.home, True)
        self.assertEqual(original.read_bytes(), b'private')

    def test_conflicting_parent_aborts_entire_plan(self):
        (self.home / '.agents').write_bytes(b'keep')
        with self.assertRaises(ValueError):
            sync.run(self.home, True)
        self.assertEqual(list(self.home.iterdir()), [self.home / '.agents'])

    def test_shipped_frontmatter(self):
        # Guard the common unquoted colon error without requiring PyYAML to install.
        for skill in [*ROOT.glob('catalog-local/*/SKILL.md'), ROOT / 'skills/grilling/SKILL.md']:
            text = skill.read_text(encoding='utf8')
            with self.subTest(skill=skill.parent.name):
                self.assertTrue(text.startswith('---\n'))
                header = text.split('---\n', 2)[1]
                self.assertIn('name: ' + skill.parent.name + '\n', header)
                self.assertTrue(sync.description(skill.read_bytes()))
                field = re.search(r'^description: (.+)$', header, re.M)[1]
                if not field.startswith(('"', "'")):
                    self.assertNotIn(': ', field)

    def test_no_external_sources_in_distribution(self):
        self.assertEqual(json.loads(sync.read(ROOT / 'catalog-sources.json')), [])
        self.assertFalse((ROOT / 'catalog-local/talking-head-recut/assets/vendor/gsap.min.js').exists())
