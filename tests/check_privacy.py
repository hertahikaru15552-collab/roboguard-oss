"""Synthetic privacy positives and compressed-byte false-positive controls."""
from pathlib import Path
import sys
import struct
from zlib import crc32

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from audit import FORBIDDEN, TEXT_ROOT, compressed_spans, path_findings


def check_paths():
    separator = bytes([92])
    drive = b"Q:" + separator
    server = 2 * separator + b"host" + separator
    valid = [
        drive + b"build" + separator + b"controller.cpp",
        b"file:" + b" " + drive + b"output",
        b"Q:" + b"/test/folder",
        b"file:" + b"///" + b"Q:" + b"/test/folder",
        b"\x00" + server + b"share" + separator + b"inputs.csv",
        2 * separator + b"?" + separator + drive + b"inputs.csv",
        2 * separator + b"?" + separator + b"UNC" + separator + b"host",
        b"/" + b"home" + b"/developer/profile",
    ]
    invalid = [
        b"\x98" + separator + drive + b"abc\x12",  # drive embedded in a component
        b"\x91" + server + b"\xad",  # no share
        b"controller/arm.cpp", b"duration 00:00:38",
    ]
    pattern = FORBIDDEN["machine path"]
    for example in valid:
        assert pattern.search(example), "missed synthetic path"
    for fragment in invalid:
        assert not pattern.search(fragment), "non-path fragment flagged"
    assert TEXT_ROOT.search("Q:" + "/控制器/输出")
    assert TEXT_ROOT.search(server.decode() + "共享")
    print(f"Path controls: {len(valid)} positives and {len(invalid)} negatives passed.")


def check_binary_boundaries():
    drive = b"Q:" + bytes([92])
    fragment = b"\xd2" + drive + b"xyz\xbc"
    assert list(path_findings(fragment, [])) == ["machine path"]
    assert list(path_findings(fragment, [(0, len(fragment))])) == ["path-like bytes in coded media"]
    for data in (b"\x00" + drive + b"xyz\x00", b"\xd2" + drive + b"xyz/file.cpp\xdf",
                 b"\xd2" + drive + b"example.py\xdf", b" " + drive + b"abc "):
        assert list(path_findings(data, [(0, len(data))])) == ["path-like bytes in coded media"]
    metadata = b"tEXt" + fragment
    image = (b"\x89PNG\r\n\x1a\n" + struct.pack(">I", len(fragment)) + metadata
             + struct.pack(">I", crc32(metadata)))
    try:
        list(compressed_spans(".png", image))
    except ValueError as error:
        assert "metadata" in str(error)
    else:
        raise AssertionError("Unexpected PNG metadata was accepted")
    print("Binary controls: metadata, nested and delimited paths remain protected.")


if __name__ == "__main__":
    check_paths()
    check_binary_boundaries()
