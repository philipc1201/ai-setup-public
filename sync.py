#!/usr/bin/env python3
"""Copy this repo's agreement, agents, grilling skill and own catalog skills to
where Claude and Codex read them, and rebuild the catalog index.

    python -X utf8 sync.py            show what would change (writes nothing)
    python -X utf8 sync.py --apply    back up changed files, then write

Standard library only. No network, no model calls.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import stat
import tempfile
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
TEXT = {'.md', '.toml', '.yaml', '.yml', '.txt', '.json', '.csv', ''}


def read(path: Path) -> bytes:
    data = path.read_bytes()
    # One line-ending style, whatever git did to the working copy.
    return data.replace(b'\r\n', b'\n') if path.suffix.lower() in TEXT else data


def check_path(root: Path, path: Path, *, directory: bool = False) -> None:
    """Reject links, junctions and conflicting files before following a path."""
    parts = path.relative_to(root).parts
    if '..' in parts or (sys.platform == 'win32' and any(':' in p or p.endswith((' ', '.')) for p in parts)):
        raise ValueError(f'Path leaves the selected directory: {path}')
    current = root
    for part in ('', *parts):
        current = current / part
        try:
            info = current.lstat()
        except FileNotFoundError:
            return
        # Windows name-surrogate tags include junctions, unlike cloud placeholders.
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_reparse_tag', 0) & 0x20000000:
            raise ValueError(f'Linked path: {current}')
        if current != path or directory:
            if not stat.S_ISDIR(info.st_mode):
                raise ValueError(f'Expected a folder: {current}')
        elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError(f'Expected a regular, unshared file: {current}')


def tree(source: Path, target: Path) -> dict[Path, bytes]:
    result = {}
    def visit(folder: Path) -> None:
        check_path(source, folder, directory=True)
        for child in sorted(folder.iterdir()):
            if child.name in {'.git', '.DS_Store', '__pycache__', 'node_modules'}:
                continue
            if child.is_dir():
                visit(child)
            elif child.suffix.lower() not in {'.zip', '.pyc'} and not child.name.startswith('.env'):
                check_path(source, child)
                result[target / child.relative_to(source)] = read(child)
    visit(source)
    return result


def source_folders(sources: list[dict]):
    for entry in sources:
        if (not isinstance(entry, dict) or not isinstance(entry.get('path'), str)
                or not Path(entry['path']).is_absolute() or not isinstance(entry.get('skills'), list)):
            raise ValueError('Each source needs an absolute path and a list of skill names.')
        base = Path(entry['path'])
        for name in entry['skills']:
            if (not isinstance(name, str) or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', name)
                    or len(name) > 64 or re.fullmatch(r'con|prn|aux|nul|com[0-9]|lpt[0-9]', name)):
                raise ValueError(f'Invalid skill name: {name!r}')
            folder = base / name
            check_path(base, folder / 'SKILL.md')
            yield folder


def load_sources() -> list[dict]:
    """Skill folders kept outside this repo: [{"path": folder, "skills": [names]}]."""
    listing = ROOT / 'catalog-sources.json'
    sources = json.loads(read(listing)) if listing.exists() else []
    if not isinstance(sources, list):
        raise ValueError('Expected a JSON list of sources.')
    for entry in sources:
        if not isinstance(entry, dict) or not isinstance(entry.get('path'), str):
            raise ValueError('Invalid source path.')
        entry['path'] = str(Path(entry['path']).expanduser())
    return sources


def missing_sources(sources: list[dict]) -> list[str]:
    """Listed skills that are not on this machine; they are skipped, not treated as an error."""
    return [str(folder) for folder in source_folders(sources) if not (folder / 'SKILL.md').is_file()]


def description(skill_md: bytes) -> str:
    """The frontmatter description of a SKILL.md: plain, quoted or folded."""
    text = skill_md.decode('utf-8', 'replace').replace('\r\n', '\n')
    match = re.match(r'---\n(.*?)\n---', text, re.S)
    if not match:
        return ''
    lines = match.group(1).split('\n')
    for i, line in enumerate(lines):
        if not line.startswith('description:'):
            continue
        value = line[len('description:'):].strip()
        if value[:1] in ('>', '|') or not value:
            block = []
            for nxt in lines[i + 1:]:
                if nxt.strip() and not nxt.startswith((' ', '\t')):
                    break
                block.append(nxt.strip())
            value = ' '.join(b for b in block if b)
        return value.strip('"\'')
    return ''


def cell(text: str, limit: int = 220) -> str:
    text = ' '.join(text.split()).replace('|', '/')
    return text if len(text) <= limit else text[:limit - 1].rstrip() + '…'


def catalog_entries(home: Path) -> dict[str, bytes]:
    """Entry files on disk, including retained user skills."""
    catalog = home / '.ai-dev-workflow/catalog'
    check_path(home, catalog, directory=True)
    skills: dict[str, bytes] = {}
    if catalog.is_dir():
        for folder in sorted(catalog.iterdir()):
            if not folder.is_dir():
                continue
            entry = folder / 'SKILL.md'
            check_path(home, entry)
            if entry.is_file():
                skills[folder.name] = entry.read_bytes()
    return skills


def build_index(state: Path, planned: dict[Path, bytes]) -> bytes:
    """Every catalog skill on disk or about to be written, plus reference-only notes."""
    notes = json.loads(read(ROOT / 'catalog-notes.json')) if (ROOT / 'catalog-notes.json').exists() else {}
    catalog = state / 'catalog'
    skills = catalog_entries(state.parent)
    for path, data in planned.items():
        if path.name == 'SKILL.md' and path.parent.parent == catalog:
            skills[path.parent.name] = data
    lines = ['# Skills catalog', '',
             'A toolbox, not a rulebook. No skill here is mandatory and none is banned: open the ones that fit the task, or none.',
             '`grilling` is the only skill that is always installed. To use anything else, read its SKILL.md from the path below.', '',
             f'{len(skills)} skills with files, {sum(1 for n in notes if n not in skills)} reference notes.', '',
             '| Skill | What it is for |', '|---|---|']
    for name in sorted(skills):
        purpose = notes.get(name, {}).get('purpose') or description(skills[name])
        target = (catalog / name / 'SKILL.md').as_posix().replace(' ', '%20')
        lines.append(f'| [{name}]({target}) | {cell(purpose)} |')
    references = sorted(n for n in notes if n not in skills)
    if references:
        lines += ['', '## Reference notes', '',
                  'Sources and ideas recorded without local skill files. Fetch from the source if one is wanted.', '',
                  '| Name | What it is | Source |', '|---|---|---|']
        for name in references:
            lines.append(f'| {name} | {cell(notes[name].get("purpose", ""))} | {cell(notes[name].get("source", ""), 120)} |')
    return ('\n'.join(lines) + '\n').encode('utf-8')


def plan(home: Path, sources: list[dict] | None = None) -> dict[Path, bytes]:
    state = home / '.ai-dev-workflow'
    agreement = read(ROOT / 'agreement/AGENTS.md').decode('utf-8').replace('{{STATE}}', state.as_posix()).encode('utf-8')
    out: dict[Path, bytes] = {
        state / 'global/AGENTS.md': agreement,
        home / '.codex/AGENTS.md': agreement,
        home / '.claude/CLAUDE.md': ('@' + (state / 'global/AGENTS.md').as_posix() + '\n').encode('utf-8'),
    }
    out.update(tree(ROOT / 'agents/claude', home / '.claude/agents'))
    out.update(tree(ROOT / 'agents/codex', home / '.codex/agents'))
    # The catalog keeps the upstream original of grilling; only the installed copies get the customized version.
    for skills_root in (home / '.claude/skills', home / '.agents/skills'):
        out.update(tree(ROOT / 'skills/grilling', skills_root / 'grilling'))
    out.update(tree(ROOT / 'catalog-local', state / 'catalog'))
    names = {path.parent.name.casefold() for path in out if path.name == 'SKILL.md'}
    for folder in source_folders(sources or []):
        if (folder / 'SKILL.md').is_file():
            if folder.name.casefold() in names:
                raise ValueError(f'Duplicate skill: {folder.name}')
            names.add(folder.name.casefold())
            out.update(tree(folder, state / 'catalog' / folder.name))
    check_path(home, state / 'CATALOG-INDEX.md')
    out[state / 'CATALOG-INDEX.md'] = build_index(state, out)
    for path in out:
        check_path(home, path)
    return out


def run(home: Path, apply: bool, sources: list[dict] | None = None) -> list[tuple[str, Path]]:
    """Return the (action, path) changes; write them only when apply is True."""
    home = Path(home).expanduser().absolute()
    if '..' in home.parts:
        raise ValueError('Use a home path without parent traversal.')
    check_path(home, home, directory=True)
    files = plan(home, sources)
    original = {}
    changes = []
    for path, data in files.items():
        previous = snapshot(home, path)
        if previous is None:
            changes.append(('create', path))
        elif previous[0] != data:
            changes.append(('replace', path))
        else:
            continue
        original[path] = previous

    backups = home / '.ai-dev-workflow/backups'
    replace = [path for action, path in changes if action == 'replace']
    if replace:
        check_path(home, backups, directory=True)
    if not apply:
        return changes
    backup = None
    try:
        if replace:
            backups.mkdir(parents=True, exist_ok=True)
            check_path(home, backups, directory=True)
            backup = Path(tempfile.mkdtemp(prefix=time.strftime('sync-%Y%m%d-%H%M%S-'), dir=backups))
            for path in replace:
                data, mode = original[path]
                saved = backup / path.relative_to(home)
                atomic_write(home, saved, data, mode, None)
        for _, path in changes:
            previous = original[path]
            atomic_write(home, path, files[path], previous[1] if previous else None, previous)
    except (OSError, ValueError, KeyboardInterrupt) as error:
        # A signal may arrive after replace but before Python records success.
        done, pending, uncertain = [], [], []
        for _, path in changes:
            relative = str(path.relative_to(home))
            try:
                current = snapshot(home, path)
            except (OSError, ValueError):
                uncertain.append(relative)
                continue
            if current is not None and current[0] == files[path]:
                done.append(relative)
            elif current == original[path]:
                pending.append(relative)
            else:
                uncertain.append(relative)
        message = [
            f'Sync stopped: {str(error) or type(error).__name__}',
            'Completed: ' + (', '.join(done) or 'none'),
            'Pending: ' + (', '.join(pending) or 'none'),
            'Check manually: ' + (', '.join(uncertain) or 'none'),
            'Backup directory: ' + (str(backup) if backup else 'none created'),
        ]
        raise RuntimeError('\n'.join(message)) from error
    return changes


def snapshot(home: Path, path: Path) -> tuple[bytes, int] | None:
    """Capture the bytes and mode of an ordinary file, checking links first."""
    check_path(home, path)
    try:
        mode = stat.S_IMODE(path.lstat().st_mode)
        return path.read_bytes(), mode
    except FileNotFoundError:
        return None


def atomic_write(home: Path, path: Path, data: bytes, mode: int | None,
                 previous: tuple[bytes, int] | None) -> None:
    check_path(home, path)
    path.parent.mkdir(parents=True, exist_ok=True)
    check_path(home, path)
    fd, name = tempfile.mkstemp(prefix='.sync-', suffix='.tmp', dir=path.parent)
    temp = Path(name)
    try:
        with os.fdopen(fd, 'wb') as stream:
            if stream.write(data) != len(data):
                raise OSError(f'Short write: {path}')
            stream.flush()
            os.fsync(stream.fileno())
        if temp.read_bytes() != data:
            raise OSError(f'Write verification failed: {path}')
        if mode is not None:
            temp.chmod(mode & 0o777)
        if snapshot(home, path) != previous:
            raise OSError(f'File changed since the sync plan was prepared: {path}')
        if previous is not None and not os.access(path, os.W_OK):
            raise PermissionError(f'File is not writable: {path}')
        os.replace(temp, path)
    finally:
        # Windows cannot unlink a read-only staging file after a failed replace.
        if temp.exists():
            check_path(home, temp)
            if sys.platform == 'win32':
                temp.chmod(stat.S_IREAD | stat.S_IWRITE)
            temp.unlink()


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8', errors='backslashreplace')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--apply', action='store_true', help='write the changes (default: only list them)')
    parser.add_argument('--home', type=Path, default=Path.home(), help="use a separate home directory for testing")
    args = parser.parse_args()
    args.home = args.home.expanduser().absolute()
    try:
        sources = load_sources()
        changes = run(args.home, args.apply, sources)
    except (ValueError, OSError, RuntimeError) as error:
        parser.error(str(error))
    for action, path in changes:
        print(f'{action:8} {path}')
    for path in missing_sources(sources):
        print(f'skipped  {path} (not found on this machine)')
    if not changes:
        print('Everything is already in sync.')
    elif args.apply:
        print(f'\n{len(changes)} files written. Backups for replacements: {args.home / ".ai-dev-workflow/backups"}.')
    else:
        print(f'\n{len(changes)} files would change. Nothing was written. Run again with --apply to install.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
