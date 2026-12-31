"""Checks for sync.py against a throwaway home folder. Run: python -X utf8 -m unittest discover -s tests"""
import hashlib
import os
import re
import shutil
import stat
import sys
import tempfile
import tomllib
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import sync  # noqa: E402


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.state = self.home / '.ai-dev-workflow'
        # An upstream catalog skill that sync does not own and must leave alone.
        up = self.state / 'catalog' / 'upstream-thing'
        up.mkdir(parents=True)
        (up / 'SKILL.md').write_text('---\nname: upstream-thing\ndescription: >\n  Folded upstream\n  description.\n---\nbody\n', encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def test_skill_frontmatter_is_plain_yaml(self):
        # YAML reads an unquoted ": " or " #" as a new key or a comment. No parser is needed to catch that.
        for skill in sorted(ROOT.glob('*/*/SKILL.md')):
            if skill.parts[len(ROOT.parts)] not in ('catalog-local', 'skills'):
                continue
            text = sync.read(skill).decode('utf-8')
            front = re.match(r'---\n(.*?)\n---\n', text, re.S)
            with self.subTest(skill=skill.parent.name):
                self.assertIsNotNone(front)
                for line in front.group(1).split('\n'):
                    match = re.match(r'[\w-]+: +([^"\'>|\[{].*)', line)
                    if match:
                        self.assertNotRegex(match.group(1), r': |:$| #')

    def test_tree_skips_finder_metadata_at_every_depth(self):
        source = self.home / 'source'
        nested = source / 'example' / 'assets'
        nested.mkdir(parents=True)
        for folder in (source, nested):
            (folder / '.DS_Store').write_bytes(b'finder')
        (nested / 'icon.svg').write_bytes(b'<svg/>')
        target = self.state / 'catalog'
        self.assertEqual(sync.tree(source, target), {
            target / 'example/assets/icon.svg': b'<svg/>',
        })

    def test_dry_run_writes_nothing(self):
        changes = sync.run(self.home, apply=False)
        self.assertTrue(changes)
        self.assertFalse((self.home / '.claude').exists())
        self.assertFalse((self.state / 'CATALOG-INDEX.md').exists())

    def test_apply_installs_every_target_and_is_idempotent(self):
        sync.run(self.home, apply=True)
        agreement = (self.state / 'global/AGENTS.md').read_text(encoding='utf-8')
        self.assertEqual(agreement, (self.home / '.codex/AGENTS.md').read_text(encoding='utf-8'))
        self.assertNotIn('{{STATE}}', agreement)
        self.assertIn(self.state.as_posix() + '/CATALOG-INDEX.md', agreement)
        for skill in ('zh-hk-copy', 'release-audit'):
            entry = self.state / 'catalog' / skill / 'SKILL.md'
            self.assertIn(entry.as_posix(), agreement)
            self.assertEqual(entry.read_bytes(), sync.read(ROOT / 'catalog-local' / skill / 'SKILL.md'))
        self.assertEqual((self.home / '.claude/CLAUDE.md').read_text(encoding='utf-8'),
                         '@' + (self.state / 'global/AGENTS.md').as_posix() + '\n')
        for name in ('pw-worker', 'pw-worker-opus', 'pw-reviewer'):
            self.assertTrue((self.home / '.claude/agents' / (name + '.md')).is_file())
        for name in ('pw-worker', 'pw-worker-sol', 'pw-reviewer'):
            self.assertTrue((self.home / '.codex/agents' / (name + '.toml')).is_file())
        for root in ('.claude/skills', '.agents/skills'):
            self.assertTrue((self.home / root / 'grilling/SKILL.md').is_file())
        self.assertFalse((self.state / 'catalog/grilling').exists())
        self.assertTrue((self.state / 'catalog/website-production-flow/SKILL.md').is_file())
        self.assertEqual(sync.run(self.home, apply=True), [])

    def test_grilling_routes_to_the_installed_copy_on_each_platform(self):
        upstream = self.state / 'catalog/grilling/SKILL.md'
        upstream.parent.mkdir()
        upstream.write_text('Upstream reference copy\n', encoding='utf-8')
        sync.run(self.home, apply=True)
        agreement = (self.state / 'global/AGENTS.md').read_text(encoding='utf-8')
        custom = sync.read(ROOT / 'skills/grilling/SKILL.md')
        for directory in ('.agents/skills', '.claude/skills'):
            relative = f'{directory}/grilling/SKILL.md'
            self.assertIn(f'~/{relative}', agreement)
            self.assertEqual((self.home / relative).read_bytes(), custom)
        self.assertEqual(upstream.read_text(encoding='utf-8'), 'Upstream reference copy\n')

    def test_sync_preserves_global_config_and_installs_no_profiles(self):
        global_config = self.home / '.codex/config.toml'
        global_config.parent.mkdir()
        original = b'sandbox_mode = "workspace-write"\n'
        global_config.write_bytes(original)
        sync.run(self.home, apply=True)
        self.assertEqual(list(global_config.parent.glob('*.config.toml')), [])
        self.assertEqual(global_config.read_bytes(), original)

    def test_changed_file_is_backed_up_before_replacement(self):
        target = self.home / '.codex/AGENTS.md'
        target.parent.mkdir(parents=True)
        target.write_text('my old agreement', encoding='utf-8')
        sync.run(self.home, apply=True)
        backups = list((self.state / 'backups').glob('sync-*/.codex/AGENTS.md'))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(encoding='utf-8'), 'my old agreement')
        self.assertNotEqual(target.read_text(encoding='utf-8'), 'my old agreement')

    def test_index_lists_local_and_upstream_skills_without_restrictions(self):
        sync.run(self.home, apply=True)
        index = (self.state / 'CATALOG-INDEX.md').read_text(encoding='utf-8')
        self.assertIn('[upstream-thing]', index)
        self.assertIn('Folded upstream description.', index)
        self.assertIn('[website-production-flow]', index)
        for word in ('prohibited', 'Placement', 'legacy-reference', 'NOT_REVIEWED'):
            self.assertNotIn(word, index)
        # sync never touches catalog skills it does not own
        self.assertEqual((self.state / 'catalog/upstream-thing/SKILL.md').read_text(encoding='utf-8').count('body'), 1)

    def test_extra_sources_add_named_skills_and_skip_archives(self):
        workshop = self.home / 'workshop/skills'
        for name in ('wanted-skill', 'unlisted-skill'):
            (workshop / name / 'references').mkdir(parents=True)
            (workshop / name / 'SKILL.md').write_text(f'---\nname: {name}\ndescription: From the workshop.\n---\n', encoding='utf-8')
            (workshop / name / 'references/notes.md').write_text('notes', encoding='utf-8')
        (workshop / 'wanted-skill.zip').write_bytes(b'PK')
        (workshop / 'wanted-skill/old.zip').write_bytes(b'PK')
        sources = [{'path': str(workshop), 'skills': ['wanted-skill', 'missing-skill']},
                   {'path': str(self.home / 'not-on-this-machine'), 'skills': ['ghost']}]
        sync.run(self.home, apply=True, sources=sources)
        catalog = self.state / 'catalog'
        self.assertTrue((catalog / 'wanted-skill/SKILL.md').is_file())
        self.assertTrue((catalog / 'wanted-skill/references/notes.md').is_file())
        self.assertFalse((catalog / 'wanted-skill/old.zip').exists())
        self.assertFalse((catalog / 'unlisted-skill').exists())
        self.assertFalse((catalog / 'ghost').exists())
        index = (self.state / 'CATALOG-INDEX.md').read_text(encoding='utf-8')
        self.assertIn('[wanted-skill]', index)
        self.assertIn('From the workshop.', index)
        self.assertEqual(sync.run(self.home, apply=True, sources=sources), [])
        self.assertEqual(sorted(sync.missing_sources(sources)),
                         sorted([str(workshop / 'missing-skill'), str(self.home / 'not-on-this-machine' / 'ghost')]))

    def test_default_install_needs_no_external_sources(self):
        self.assertEqual(sync.load_sources(), [])
        home = self.home / 'test user 測試'
        self.assertTrue(sync.run(home, apply=False))
        self.assertFalse(home.exists())
        sync.run(home, apply=True)
        state = home / '.ai-dev-workflow'
        index = (state / 'CATALOG-INDEX.md').read_text(encoding='utf-8')
        bundled = sorted((ROOT / 'catalog-local').glob('*/SKILL.md'))
        self.assertTrue(bundled)
        self.assertIn(f'{len(bundled)} skills with files, 0 reference notes.', index)
        for skill in bundled:
            installed = state / 'catalog' / skill.parent.name / 'SKILL.md'
            self.assertEqual(installed.read_bytes(), sync.read(skill))
            self.assertIn(installed.as_posix().replace(' ', '%20'), index)
        self.assertEqual(sync.run(home, apply=False), [])

    def test_repeated_installs_preserve_both_backup_versions(self):
        from unittest.mock import patch
        target = self.home / '.claude/CLAUDE.md'
        target.parent.mkdir()
        with patch.object(sync.time, 'strftime', return_value='sync-same-second'):
            for content in (b'first', b'second'):
                target.write_bytes(content)
                sync.run(self.home, apply=True)
        backups = (self.state / 'backups').glob('sync-*/.claude/CLAUDE.md')
        self.assertEqual({p.read_bytes() for p in backups}, {b'first', b'second'})

    def test_roles_match_the_three_tier_division(self):
        def claude(name):
            text = (ROOT / 'agents/claude' / (name + '.md')).read_text(encoding='utf-8')
            return dict(line.split(': ', 1) for line in text.split('---')[1].strip().splitlines())
        self.assertEqual(claude('pw-worker')['model'], 'sonnet')
        self.assertEqual(claude('pw-worker-opus')['model'], 'opus')
        self.assertEqual(claude('pw-reviewer')['model'], 'inherit')
        self.assertEqual(claude('pw-reviewer')['tools'], 'Read, Glob, Grep')
        def codex(name):
            return tomllib.loads((ROOT / 'agents/codex' / (name + '.toml')).read_text(encoding='utf-8'))
        self.assertEqual(codex('pw-worker')['model'], 'gpt-6-luna')
        self.assertEqual(codex('pw-worker-sol')['model'], 'gpt-6.2-sol')
        self.assertNotIn('model', codex('pw-reviewer'))
        # Codex sub-agents inherit the lead's sandbox, and an effort in the role file would override the
        # effort the lead passes, so the role files must carry neither.
        for name in ('pw-worker', 'pw-worker-sol', 'pw-reviewer'):
            self.assertNotIn('sandbox_mode', codex(name))
            self.assertNotIn('model_reasoning_effort', codex(name))
        self.assertIn('read-only by instruction', codex('pw-reviewer')['developer_instructions'])

    def test_agreement_and_grilling_follow_the_no_dash_rule(self):
        for path in (ROOT / 'agreement/AGENTS.md', ROOT / 'skills/grilling/SKILL.md'):
            text = path.read_text(encoding='utf-8')
            body = text.split('---', 2)[2] if text.startswith('---') else text
            body = re.sub(r'^\|[-|]+\|$', '', body, flags=re.M)  # markdown table rule
            self.assertIsNone(re.search(r'[—–]|──| -- ', body), path.name)


class SyncBackupTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name) / 'user'
        self.home.mkdir()

    def test_backup_failure_leaves_all_targets_unchanged(self):
        first = self.home / '.codex/AGENTS.md'
        second = self.home / '.claude/CLAUDE.md'
        for target in (first, second):
            target.parent.mkdir()
            target.write_bytes(b'original')
        replace = os.replace

        def fail_second_backup(source, path):
            if 'backups' in path.parts and path.name == 'CLAUDE.md':
                raise OSError('backup failed')
            return replace(source, path)

        with patch.object(sync.os, 'replace', fail_second_backup), self.assertRaisesRegex(RuntimeError, 'backup failed'):
            sync.run(self.home, True)
        for target in (first, second):
            self.assertEqual(target.read_bytes(), b'original')
        self.assertFalse((self.home / '.ai-dev-workflow/global').exists())
        self.assertEqual(list(self.home.rglob('.sync-*.tmp')), [])


class SyncRecoveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name) / 'home'
        self.first = self.home / '.codex/AGENTS.md'
        self.second = self.home / '.claude/CLAUDE.md'
        for path in (self.first, self.second):
            path.parent.mkdir(parents=True)
            path.write_bytes(b'original')
            if os.name != 'nt':
                path.chmod(0o640)
        self.enterContext(patch.object(sync, 'plan', return_value={self.first: b'new', self.second: b'updated'}))

    def assert_recoverable(self, message):
        self.assertEqual(self.first.read_bytes(), b'new')
        self.assertEqual(self.second.read_bytes(), b'original')
        self.assertIn(f'Completed: {self.first.relative_to(self.home)}', message)
        self.assertIn(f'Pending: {self.second.relative_to(self.home)}', message)
        backup = Path(message.splitlines()[-1].removeprefix('Backup directory: '))
        self.assertEqual(list(self.home.rglob('.sync-*.tmp')), [])
        for target in (self.first, self.second):
            saved = backup / target.relative_to(self.home)
            self.assertEqual(saved.read_bytes(), b'original')
            if os.name != 'nt':
                self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o640)
                self.assertEqual(stat.S_IMODE(saved.stat().st_mode), 0o640)
        return backup

    def test_cli_reports_interruption_without_traceback(self):
        from io import StringIO
        with patch.object(sys, 'argv', ['sync.py', '--apply', '--home', str(self.home)]), \
                patch.object(sync.os, 'replace', side_effect=PermissionError('locked')), \
                patch.object(sys, 'stderr', StringIO()) as output, self.assertRaises(SystemExit) as exit_code:
            sync.main()
        self.assertEqual(exit_code.exception.code, 2)
        for label in ('locked', 'Completed: none', 'Pending:', 'Backup directory:'):
            self.assertIn(label, output.getvalue())
        self.assertNotIn('Traceback', output.getvalue())

    def test_interrupted_after_replace_reports_actual_state(self):
        replace = os.replace

        def interrupt(source, path):
            replace(source, path)
            if path == self.first:
                raise KeyboardInterrupt

        with patch.object(sync.os, 'replace', interrupt), self.assertRaises(RuntimeError) as error:
            sync.run(self.home, True)
        self.assert_recoverable(str(error.exception))

    def test_short_write_is_recoverable_and_rerun_completes(self):
        open_file = os.fdopen
        opened = 0

        @contextmanager
        def short_write(fd, mode):
            nonlocal opened
            opened += 1
            with open_file(fd, mode) as stream:
                if opened == 4:  # Two backups, first target, then second target.
                    write = stream.write
                    with patch.object(stream, 'write', lambda data: write(data[:1])):
                        yield stream
                else:
                    yield stream

        with patch.object(sync.os, 'fdopen', short_write), self.assertRaisesRegex(RuntimeError, 'Short write') as error:
            sync.run(self.home, True)
        self.assert_recoverable(str(error.exception))
        self.assertEqual(sync.run(self.home, True), [('replace', self.second)])
        self.assertEqual(self.second.read_bytes(), b'updated')
        self.assertEqual(sync.run(self.home, False), [])

    def test_locked_target_and_restore_to_clean_profile(self):
        replace = os.replace

        def deny_locked(source, path):
            if path == self.second:
                raise PermissionError('simulated Windows sharing violation')
            return replace(source, path)

        private = self.home / '.ai-dev-workflow/catalog/demo/customer.txt'
        private.parent.mkdir(parents=True)
        private.write_bytes(b'synthetic private content')
        expected = hashlib.sha256(self.second.read_bytes()).digest()
        with patch.object(sync.os, 'replace', deny_locked), self.assertRaisesRegex(RuntimeError, 'sharing violation') as error:
            sync.run(self.home, True)
        backup = self.assert_recoverable(str(error.exception))
        clean = self.home.parent / 'restored'
        shutil.copytree(backup, clean)
        for target in (self.first, self.second):
            restored = clean / target.relative_to(self.home)
            self.assertEqual(hashlib.sha256(restored.read_bytes()).digest(), expected)
            if os.name != 'nt':
                self.assertEqual(stat.S_IMODE(restored.stat().st_mode), 0o640)
        self.assertFalse((clean / private.relative_to(self.home)).exists())
        self.assertTrue(private.is_file())

    def test_later_edit_is_preserved(self):
        fsync = os.fsync
        staged = 0

        def edit_while_staging(fd):
            nonlocal staged
            fsync(fd)
            staged += 1
            if staged == 4:
                self.second.write_bytes(b'newer manual edit')

        with patch.object(sync.os, 'fsync', edit_while_staging), self.assertRaisesRegex(RuntimeError, 'File changed') as error:
            sync.run(self.home, True)
        self.assertIn(f'Check manually: {self.second.relative_to(self.home)}', str(error.exception))
        self.assertEqual(self.second.read_bytes(), b'newer manual edit')
        self.assertEqual(list(self.home.rglob('.sync-*.tmp')), [])


if __name__ == '__main__':
    unittest.main()
