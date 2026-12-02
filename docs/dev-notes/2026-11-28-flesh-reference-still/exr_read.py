# docs/dev-notes/2026-11-28-flesh-reference-still/exr_read.py
#
# A reader for the one kind of OpenEXR file render_net_teacher.py writes: scanline parts (one, or Blender's one part a
# pass), NO compression. numpy only, so it runs inside Blender's Python and outside it.
import struct

import numpy as np

DTYPES = {0: np.uint32, 1: np.float16, 2: np.float32}


def read_exr(path):
    """{channel name: (H, W) float32 array}, rows top to bottom."""
    buf = open(path, 'rb').read()
    assert struct.unpack_from('<I', buf, 0)[0] == 20000630, 'not an OpenEXR file'
    flags = struct.unpack_from('<I', buf, 4)[0]
    assert not flags & 0xA00, 'tiled or deep: not handled'
    multi = bool(flags & 0x1000)
    pos, parts = 8, []
    while True:
        attrs = {}
        while buf[pos] != 0:
            end = buf.index(b'\0', pos); name = buf[pos:end].decode(); pos = end + 1
            pos = buf.index(b'\0', pos) + 1
            size = struct.unpack_from('<i', buf, pos)[0]; pos += 4
            attrs[name] = buf[pos:pos + size]; pos += size
        pos += 1
        parts.append(attrs)
        if not multi or buf[pos] == 0:
            break
    if multi:
        pos += 1
    out = {}
    for attrs in parts:
        assert attrs['compression'][0] == 0, 'compressed: write with exr_codec NONE'
        chans, q, raw = [], 0, attrs['channels']
        while raw[q] != 0:
            end = raw.index(b'\0', q); name = raw[q:end].decode(); q = end + 1
            chans.append((name, struct.unpack_from('<i', raw, q)[0])); q += 16
        x0, y0, x1, y1 = struct.unpack('<4i', attrs['dataWindow'])
        W, H = x1 - x0 + 1, y1 - y0 + 1
        row = sum(np.dtype(DTYPES[k]).itemsize for _, k in chans) * W
        offsets = np.frombuffer(buf, dtype='<u8', count=H, offset=pos); pos += 8 * H
        for name, _ in chans:
            out[name] = np.empty((H, W), np.float32)
        for off in offsets:
            q = int(off) + (4 if multi else 0)
            y, size = struct.unpack_from('<2i', buf, q)
            assert size == row
            q += 8
            for name, kind in chans:
                dt = np.dtype(DTYPES[kind])
                out[name][y - y0] = np.frombuffer(buf, dtype=dt.newbyteorder('<'), count=W, offset=q)
                q += dt.itemsize * W
    return out
