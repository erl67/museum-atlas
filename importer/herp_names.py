"""Rebuild the offline English name lookup from local iNaturalist and ITIS releases."""

import argparse
import csv
import io
import json
import sqlite3
import zipfile
from collections import defaultdict
from pathlib import Path

from .gbif import REFERENCE, identification, museum_identification, table


# iNaturalist rank filters and corresponding accepted ITIS ancestor TSNs.
SCOPES = {
    'herps': ('class', {'Reptilia': 173420, 'Amphibia': 173747}),
    'mammals': ('class', {'Mammalia': 179913}),
    'paleontology': ('phylum', {'Chordata': 331030}),  # ITIS Vertebrata
    'paleobotany': ('kingdom', {'Plantae': 202422}),
    'mollusks': ('phylum', {'Mollusca': 69458}),
    'botany': ('kingdom', {'Plantae': 202422}),
}


def names_for_collection(occurrences, inaturalist, itis, *, collection='herps', verbatim=None):
    rank, ancestors = SCOPES[collection]
    wanted = set()
    ids = set()
    for _, row in table(occurrences, ['scientificName']):
        ids.add(row['gbifID'])
        original = identification(row)
        for name in [original, ' '.join(original.split()[:2]), row.get('species'), row.get('genus'),
                     row.get('genericName'), ' '.join(row.get('acceptedScientificName', '').split()[:3])]:
            if name:
                wanted.add(name.casefold())
    if verbatim:
        for _, row in table(verbatim, ['gbifID'], gbif_ids=ids):
            original = museum_identification(row).casefold()
            wanted.update([original, ' '.join(original.split()[:2])])

    with zipfile.ZipFile(inaturalist) as archive:
        def rows(member):
            with archive.open(member) as source, io.TextIOWrapper(source, encoding='utf-8-sig', newline='') as stream:
                yield from csv.DictReader(stream)
        taxa = {r['id']: r['scientificName'].casefold() for r in rows('taxa.csv')
                if r[rank] in ancestors}
        common = {}
        for r in rows('VernacularNames-english.csv'):
            if r['id'] in taxa and r['vernacularName'] and not r['countryCode'] and not r['locality']:
                common.setdefault(taxa[r['id']], r['vernacularName'])

    # Look up accepted ITIS taxa in the selected lineages, then join
    # museum synonyms only when they resolve to a single accepted taxon.
    with sqlite3.connect(itis.resolve().as_uri() + '?mode=ro', uri=True) as db:
        within = "('-' || h.hierarchy_string || '-') LIKE ?"
        accepted = {tsn: name.casefold() for tsn, name in db.execute("""
            SELECT t.tsn, t.complete_name FROM hierarchy h JOIN taxonomic_units t ON t.tsn=h.tsn
            WHERE """ + ' OR '.join([within] * len(ancestors)), [f'%-{tsn}-%' for tsn in ancestors.values()])}
        for tsn, name in db.execute("""
            SELECT tsn, vernacular_name FROM vernaculars WHERE language='English'
            ORDER BY approved_ind DESC, vern_id
        """):
            if tsn in accepted:
                common.setdefault(accepted[tsn], name)
        synonyms = defaultdict(set)
        alternate_names = defaultdict(set)
        for name, tsn in db.execute("""
            SELECT t.complete_name, s.tsn_accepted FROM synonym_links s JOIN taxonomic_units t ON t.tsn=s.tsn
        """):
            if tsn in accepted:
                alias, target = name.casefold(), accepted[tsn]
                synonyms[alias].add(target)
                if alias in common and len(alias.split()) == len(target.split()):
                    alternate_names[target].add(alias)
        for target, aliases in alternate_names.items():
            labels = {common[alias] for alias in aliases if len(synonyms[alias]) == 1}
            if len(labels) == 1:
                common.setdefault(target, next(iter(labels)))
        for name, targets in synonyms.items():
            if len(targets) == 1 and (target := next(iter(targets))) in common:
                common.setdefault(name, common[target])
    return {key: common[key] for key in sorted(wanted & common.keys())}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ['occurrences', 'inaturalist', 'itis']:
        parser.add_argument(argument, type=Path)
    parser.add_argument('--collection', choices=SCOPES, default='herps')
    parser.add_argument('--verbatim', type=Path)
    args = parser.parse_args()
    names = names_for_collection(**vars(args))
    target = REFERENCE / (args.collection.removesuffix('s') + '-names.json')
    target.write_text(json.dumps(names, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
