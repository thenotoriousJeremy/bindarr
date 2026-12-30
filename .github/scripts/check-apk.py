"""What Google Play looks at in an APK or AAB: over 10 MB of DEX it has rules on how well
that is shrunk, so this keeps it under; and native libraries
that load on 16 KB memory pages (64-bit ones only). Usage: check-apk.py FILE"""
import struct
import sys
import zipfile

MAX_DEX = 10_000_000
PAGE = 16 * 1024


def smallest_alignment(elf):
    """The least p_align of an ELF64 library's LOAD segments."""
    offset, = struct.unpack_from('<Q', elf, 32)
    size, count = struct.unpack_from('<HH', elf, 54)
    headers = (offset + i * size for i in range(count))
    return min(struct.unpack_from('<Q', elf, at + 48)[0] for at in headers if struct.unpack_from('<I', elf, at)[0] == 1)


problems = []
with zipfile.ZipFile(sys.argv[1]) as package:
    dex = sum(i.file_size for i in package.infolist() if i.filename.endswith('.dex'))
    print(f'DEX: {dex:,} bytes')
    if not 0 < dex <= MAX_DEX:
        problems.append(f'{dex:,} bytes of DEX, over {MAX_DEX:,}: is R8 still on?')
    libraries = [n for n in package.namelist() if n.endswith('.so') and ('/arm64-v8a/' in n or '/x86_64/' in n)]
    for name in libraries:
        align = smallest_alignment(package.read(name))
        print(f'{name}: {align}')
        if align < PAGE:
            problems.append(f'{name} is aligned to {align}, not {PAGE}')
    if not libraries:
        problems.append('no 64-bit libraries')
for problem in problems:
    print(f'::error::{problem}')
sys.exit(bool(problems))
