"""Write content-addressed record chunks and their search postings."""

import gzip
import hashlib
import json
from collections import defaultdict
from itertools import pairwise


def pack_records(records, directory, text_columns, taxon_columns):
    # Repeated field strings are shared in memory after decoding on the client.
    strings = {'': 0}
    def index(value):
        return strings.setdefault(value, len(strings))
    rows = []
    postings = [defaultdict(list), defaultdict(list)]
    for row_index, record in enumerate(records):
        identifier, point, extra, english, method, values = record
        fields = [index(value) for value in values]
        rows.append([identifier, *point, extra, index(english), index(method), *fields])
        texts = {index(english), *(fields[i] for i in text_columns)}
        taxa = {fields[i] for i in taxon_columns}
        for table, keys in zip(postings, (texts, taxa)):
            for key in keys - {0}:
                table[key].append(row_index)
    # Delta coding keeps even the postings for common countries and genera small.
    tables = []
    for table in postings:
        entries = []
        for key, indices in sorted(table.items()):
            deltas = [value - previous for previous, value in pairwise([0, *indices])]
            entries.append([key, deltas])
        tables.append(entries)
    raw = json.dumps([list(strings), rows, tables], separators=(',', ':'), ensure_ascii=False).encode()
    contents = gzip.compress(raw, compresslevel=6, mtime=0)
    name = hashlib.sha256(contents).hexdigest()[:24] + '.json.gz'
    (directory / name).write_bytes(contents)
    return name
