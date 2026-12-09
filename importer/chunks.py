"""Write content-addressed record chunks and their search postings."""

import gzip
import hashlib
import json
from collections import defaultdict
from itertools import pairwise


class PreparationChunks:
    def __init__(self, directory, names, text_columns, taxon_columns):
        directory.mkdir()
        self.directory = directory
        self.text_columns = text_columns
        self.taxon_columns = taxon_columns
        self.groups = {key: {'name': label, 'count': 0, 'mapped': 0, 'files': []} for key, label in names.items()}
        self.pending = defaultdict(list)

    def add(self, key, identifier, point, extra, english, method, values):
        mapped = point is not None
        group = self.groups[key]
        group['count'] += 1
        group['mapped'] += int(mapped)
        # Separate batches let existing mapped chunks keep their content-addressed URLs.
        batch = self.pending[key, mapped]
        batch.append((identifier, point if mapped else (None, None), extra, english, method, values))
        if len(batch) == 8192:
            self._flush(key, batch)

    def _flush(self, key, batch):
        file = pack_records(batch, self.directory, self.text_columns, self.taxon_columns)
        self.groups[key]['files'].append(file)
        batch.clear()

    def finish(self):
        for (key, _), batch in self.pending.items():
            if batch:
                self._flush(key, batch)
        return self.groups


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
