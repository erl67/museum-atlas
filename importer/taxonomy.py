"""Resolve catalogue names to English names from the AviList extended checklist."""

import csv
import json
from collections import defaultdict


def taxon_key(name):
    return ' '.join(name.casefold().split())


class BirdNames:
    def __init__(self, checklist, crosswalk):
        with checklist.open(encoding='utf-8-sig', newline='') as stream:
            reader = csv.DictReader(stream)
            required = {'RANK', 'SCIENTIFIC NAME', 'ENGLISH NAME: AVILIST', 'PROTONYM'}
            if missing := required - set(reader.fieldnames or []):
                raise ValueError(f'{checklist.name}: missing AviList columns {sorted(missing)}')
            taxa = [(row['RANK'], taxon_key(row['SCIENTIFIC NAME']),
                     row['ENGLISH NAME: AVILIST'].strip(), taxon_key(row['PROTONYM']))
                    for row in reader if row['RANK'] in {'species', 'subspecies'}]

        species = {name: english for rank, name, english, _ in taxa if rank == 'species' and english}
        self.accepted = {}
        protonyms = defaultdict(set)
        for rank, name, _, original in taxa:
            parent = name if rank == 'species' else name.rsplit(' ', 1)[0]
            if parent in species:
                self.accepted[name] = species[parent]
                if original:
                    protonyms[original].add(parent)
        self.original_names = {name: species[next(iter(parents))]
                               for name, parents in protonyms.items() if len(parents) == 1}

        aliases = json.loads(crosswalk.read_text(encoding='utf-8'))
        self.overrides = {taxon_key(name): english for name, english in aliases['otherEnglishNames'].items()}

        def resolve_target(target):
            target_key = taxon_key(target)
            if target_key not in self.accepted:
                raise ValueError(f'{crosswalk.name}: {target!r} is missing from {checklist.name}')
            return self.accepted[target_key]

        self.overrides.update({taxon_key(name): resolve_target(target)
                               for name, target in aliases['avilistNames'].items()})
        self.by_country = {(taxon_key(name), taxon_key(country)): resolve_target(target)
                           for name, countries in aliases['byCountry'].items()
                           for country, target in countries.items()}

    def common_name(self, scientific, country=''):
        key = taxon_key(scientific)
        english = (self.by_country.get((key, taxon_key(country))) or self.overrides.get(key)
                   or self.accepted.get(key) or self.original_names.get(key))
        if english:
            return english
        parts = key.split()
        if len(parts) == 3 and all(part.isalpha() for part in parts):
            parent = ' '.join(parts[:2])
            return self.accepted.get(parent) or self.original_names.get(parent)
        return None
