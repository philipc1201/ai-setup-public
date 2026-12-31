"""Compare two stable local file trees by relative path and SHA-256, without writing."""
import hashlib
import os
from pathlib import Path
import stat
import sys


def checked(path):
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError('link or reparse point')
    return info


def check_root(root):
    for parent in (*reversed(root.parents), root):
        if not stat.S_ISDIR(checked(parent).st_mode):
            raise ValueError('not a directory')


def files(root):
    result = {}
    pending = [root]
    while pending:
        for item in pending.pop().iterdir():
            mode = checked(item).st_mode
            if stat.S_ISDIR(mode):
                pending.append(item)
            elif stat.S_ISREG(mode):
                result[item.relative_to(root).as_posix()] = item
            else:
                raise ValueError('special file')
    return result


def signature(path):
    info = checked(path)
    if not stat.S_ISREG(info.st_mode):
        raise ValueError('file changed type')
    with path.open('rb') as stream:
        start = os.fstat(stream.fileno())
        if not os.path.samestat(info, start):
            raise ValueError('file changed')
        digest = hashlib.file_digest(stream, 'sha256').digest()
        end = os.fstat(stream.fileno())
    if (start.st_size, start.st_mtime_ns) != (end.st_size, end.st_mtime_ns):
        raise ValueError('file changed')
    return digest


def compare(reference, candidate):
    check_root(reference)
    check_root(candidate)
    if reference.samefile(candidate) or any(
            root.samefile(parent) for root, other in ((reference, candidate), (candidate, reference))
            for parent in other.parents):
        raise ValueError('use separate trees')
    left, right = files(reference), files(candidate)
    if not left:
        raise ValueError('empty reference')
    for key in sorted(left.keys() | right.keys()):
        if key not in left:
            yield 'extra', key
        elif key not in right:
            yield 'missing', key
        elif left[key].samefile(right[key]):
            raise ValueError('shared file')
        elif signature(left[key]) != signature(right[key]):
            yield 'changed', key


def main():
    try:
        if sys.version_info < (3, 11) or len(sys.argv) != 3 or any('..' in Path(p).parts for p in sys.argv[1:]):
            raise ValueError('paths')
        differences = list(compare(*(Path(p).absolute() for p in sys.argv[1:])))
    except (OSError, ValueError, RuntimeError):
        print('Cannot compare. Use Python 3.11+, separate stable local folders, regular files and no links or ..')
        return 2
    for kind, name in differences:
        print(kind, ascii(name))
    if not differences:
        print('Relative file paths and SHA-256 match. Approval not checked.')
    return int(bool(differences))


if __name__ == '__main__':
    sys.exit(main())
