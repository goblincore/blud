"""Shared pytest fixtures — hand-crafted minimal byte blobs for parsers.

Struct layouts transcribed from NotBlood source:
  SEQ:  source/blood/src/seq.h   — Seq, SEQFRAME
  RFF:  Build engine RFF v3.1    — see scripts/extract_blood_sprites.py
"""
from __future__ import annotations

import struct

import pytest


@pytest.fixture
def minimal_rff_bytes() -> bytes:
    """Minimal RFF v3.1 with one fake file entry. FAT encrypted per startKey rule."""
    magic = b"RFF\x1a"
    version = 0x0301
    num_files = 1
    # Payload: 10 bytes of 'X' right after the 16-byte header
    payload = b"X" * 10
    payload_offset = 16  # right after header
    fat_offset = 16 + len(payload)
    # FAT entry: 48 bytes. Layout:
    #  bytes 0-15: unused1
    #  bytes 16-19: offset (u32 LE)
    #  bytes 20-23: size (u32 LE)
    #  bytes 24-31: unused2
    #  byte 32: flags
    #  bytes 33-35: ext (3 ascii chars)
    #  bytes 36-43: name (8 ascii chars, NUL-padded)
    #  bytes 44-47: id (u32 LE)
    entry = bytearray(48)
    struct.pack_into("<II", entry, 16, payload_offset, len(payload))
    entry[32] = 0x00  # flags: no DICT_CRYPT
    entry[33:36] = b"QAV"
    entry[36:44] = b"TESTQAV\x00"
    struct.pack_into("<I", entry, 44, 42)  # resource id = 42
    # Encrypt FAT per RFF rule (startKey = entry[0] = 0x00 here)
    start_key = entry[0]
    enc = bytes(b ^ ((start_key + (i >> 1)) & 0xFF) for i, b in enumerate(entry))
    header = struct.pack("<4sIII", magic, version, fat_offset, num_files)
    return header + payload + enc


@pytest.fixture
def minimal_seq_bytes() -> bytes:
    """Minimal SEQ with 2 frames. Layout from seq.h + m2-asset-extraction.md.

    Header (16 bytes): "SEQ\\x1a", version(u16), nFrames(u16),
                       ticksPerFrame(u16), nSoundID(u16), flags(u32)
    Each SEQFRAME: 8 bytes bitfield.
      tile: bits 0-11, tile2: bits 44-47.
      Frame 0: tile=100, frame 1: tile=101.
    """
    header = struct.pack("<4sHHHHI", b"SEQ\x1a", 0x300, 2, 8, 0, 0)
    # Frame 0: tile=100 (bits 0-11), rest zero
    f0 = 100 & 0xFFF
    # Frame 1: tile=101
    f1 = 101 & 0xFFF
    frames = struct.pack("<QQ", f0, f1)
    return header + frames
