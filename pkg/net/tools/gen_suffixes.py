#!/usr/bin/env python3
"""Writes ../suffix_data.blood from a public suffix list in libpsl's DAFSA form.

    python3 -I gen_suffixes.py [DAFSA] [VERSION]

The input is Fedora's /usr/share/publicsuffix/public_suffix_list.dafsa, package
publicsuffix-list-dafsa. VERSION is that package's version, for the comment in the output.
The list is Mozilla's and MPL-2.0. Nothing else is read.
"""

import hashlib
import os
import sys

HEADER = b".DAFSA@PSL_0   \n"

# The flags libpsl stores after each name.
EXCEPTION, WILDCARD, ICANN, PRIVATE = 1, 2, 4, 8


def child_offsets(graph, at):
    """The nodes that the offset list at `at` points to. Each offset adds to the one before."""
    node = at
    while True:
        first = graph[at]
        kind = first & 0x60
        if kind == 0x60:
            node += (first & 0x1F) << 16 | graph[at + 1] << 8 | graph[at + 2]
            at += 3
        elif kind == 0x40:
            node += (first & 0x1F) << 8 | graph[at + 1]
            at += 2
        else:
            node += first & 0x3F
            at += 1
        yield node
        if first & 0x80:
            return


def decode(graph):
    """Every (name, flags) in the graph. The high bit ends a label or an offset list."""
    pending = [(0, b"")]
    while pending:
        list_at, prefix = pending.pop()
        for at in child_offsets(graph, list_at):
            word = bytearray(prefix)
            while True:
                byte = graph[at]
                at += 1
                if byte & 0xF0 == 0x80:
                    yield to_text(word), byte & 0x0F
                    break
                word.append(byte & 0x7F)
                if byte & 0x80:
                    pending.append((at, bytes(word)))
                    break


def to_text(word):
    """Undoes the 7-bit form of UTF-8: 0x1F, the lead byte without its high bit, then six bits a byte."""
    out = bytearray()
    at = 0
    while at < len(word):
        if word[at] != 0x1F:
            out.append(word[at])
            at += 1
            continue
        lead = word[at + 1] | 0x80
        end = at + (3 if lead < 0xE0 else 4 if lead < 0xF0 else 5)
        out.append(lead)
        out += bytes(byte & 0x3F | 0x80 for byte in word[at + 2 : end])
        at = end
    return out.decode("utf-8")


def tag(flags):
    if flags & EXCEPTION:
        return "!"
    if flags & WILDCARD:
        return "I" if flags & ICANN else "P"
    return "i" if flags & ICANN else "p"


def main():
    source = sys.argv[1] if len(sys.argv) > 1 else "/usr/share/publicsuffix/public_suffix_list.dafsa"
    version = sys.argv[2] if len(sys.argv) > 2 else "unknown"
    with open(source, "rb") as file:
        data = file.read()
    if not data.startswith(HEADER):
        sys.exit(f"{source}: not a libpsl DAFSA file")

    tags = {}
    for name, flags in decode(data[len(HEADER) :]):
        if name in tags or not flags & (ICANN | PRIVATE):
            sys.exit(f"{source}: unexpected entry {name!r} with flags {flags}")
        tags[name] = tag(flags)
    rules = len(tags)
    for name in list(tags):
        while "." in name:
            name = name.split(".", 1)[1]
            tags.setdefault(name, "-")

    lines = sorted(f"{name} {kind}".encode() for name, kind in tags.items())
    # A space sorts before every byte a name can hold, so this is also the order of the names.
    assert [line[:-2] for line in lines] == sorted(name.encode() for name in tags)
    text = b"".join(b"    " + line + b"\n" for line in lines).decode()

    target = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "suffix_data.blood")
    with open(target + ".tmp", "w", encoding="utf-8") as file:
        file.write(
            f"""\
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of
// the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
//
// Mozilla's Public Suffix List (https://publicsuffix.org/), and nothing but its data. This file alone
// is MPL-2.0. Do not edit it: tools/gen_suffixes.py writes it.
//
// Source: publicsuffix-list-dafsa {version} from Fedora, public_suffix_list.dafsa
// SHA-256: {hashlib.sha256(data).hexdigest()}
// Rules: {rules}, with every name outside ASCII in both its Unicode and its punycode form
namespace net

/// One name a line, sorted by bytes, then a space and a tag:
///
/// - `i` and `p`: the name is a suffix, from the ICANN or the private section.
/// - `I` and `P`: every name directly below it is a suffix (`*.name`), and so is the name itself.
/// - `!`: an exception to the `*` above it.
/// - `-`: no rule, only a step on the way to a longer name.
priv const SUFFIXES: str = \"\"\"
{text}    \"\"\"
"""
        )
    os.replace(target + ".tmp", target)
    print(f"{rules} rules, {len(tags) - rules} steps")


if __name__ == "__main__":
    main()
