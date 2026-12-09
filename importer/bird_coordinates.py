"""Source-guarded geographic decisions for the ORNIS bird catalogue."""

import json
from pathlib import Path

from .geography import context, coordinate_pair, coordinate_signature, normalize


class BirdCoordinateCorrections:
    def __init__(self, path=None):
        path = path or Path(__file__).resolve().parents[1] / 'reference' / 'ornis-coordinate-corrections.json'
        self.by_id = {}
        for entry in json.loads(path.read_bytes()):
            if not coordinate_pair(*entry['new']):
                raise ValueError(f"Invalid reviewed position for {entry['ids'][0]}")
            signature = tuple(map(coordinate_signature, entry['old']))
            place = tuple(map(normalize, entry['locality']))
            for identifier in entry['ids']:
                if identifier in self.by_id:
                    raise ValueError(f'Duplicate ORNIS coordinate correction for {identifier}')
                self.by_id[identifier] = place, signature, entry

    def match(self, row, columns):
        decision = self.by_id.get(row[columns['catalogue']])
        if decision is None:
            return None
        place, signature, entry = decision
        raw = (row[columns['latitude']], row[columns['longitude']])
        if tuple(map(coordinate_signature, raw)) != signature or context(row, columns) != place[:4]:
            return None
        if any(key in row and normalize(row[key]) != value for key, value in zip(('island', 'waterBody'), place[4:])):
            return None
        return entry

    def donor(self, row, columns):
        decision = self.match(row, columns)
        if decision is None:
            return row
        # Region centres and decisions for missing coordinates are not observations.
        if not decision['donor'] or not coordinate_pair(row[columns['latitude']], row[columns['longitude']]):
            return None
        lat, lon = decision['new']
        return {**row, columns['latitude']: lat, columns['longitude']: lon}

    def supersedes(self, identifier, point):
        known = self.by_id.get(identifier)
        return known is not None and point[::-1] in known[2]['supersedes']


def correction_note(decision):
    prefix = 'Atlas locality estimate corrected' if decision['old'] == ['', ''] else 'Coordinates corrected from Ornis'
    return f"{prefix}. {decision['method']}."
