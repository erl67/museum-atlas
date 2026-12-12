"""CM Herps preparation rules and the Herps importer entry point."""

import re
from functools import lru_cache

from .gbif import geography, identification, import_gbif, verbatim_axis


GROUPS = {
    'alcohol': 'Alcohol specimens', 'skeleton': 'Skeletons', 'formalin': 'Formalin specimens',
    'shell': 'Shells & eggshells', 'partial': 'Partial skeletons', 'cleared': 'Cleared & stained',
    'skull': 'Skulls', 'dry': 'Dried specimens & skins', 'mount': 'Mounts & casts',
    'other': 'Other / unspecified', 'types': 'Types',
}


@lru_cache(maxsize=1024)
def preparation_group(value):
    # Use the primary material in a composite preparation. A turtle shell with
    # fluid parts and an alcohol specimen with a tissue sample keep their identities.
    primary = value.casefold().partition(';')[0].strip()
    if 'cleared' in primary and 'stained' in primary:
        return 'cleared'
    if re.match(r'(?:\d+ )?(?:whole animal|specimen\w*).*?in alcohol', primary):
        return 'alcohol'
    if 'partial skeleton' in primary:
        return 'partial'
    if primary.startswith('skeleton'):
        return 'skeleton'
    if 'shell' in primary and not primary.startswith('skull'):
        return 'shell'
    if 'mount' in primary or 'cast' in primary or 'model' in primary:
        return 'mount'
    if primary.startswith(('skull', 'dried skull')):
        return 'skull'
    if 'formalin' in primary:
        return 'formalin'
    if 'alcohol' in primary or primary.startswith('fluid'):
        return 'alcohol'
    if 'skin' in primary or 'dried' in primary or 'mummif' in primary:
        return 'dry'
    if primary in {'teeth', 'fangs', 'vertebrae', 'limb bones'}:
        return 'partial'
    return 'other'


def import_herps(path, data_dir, report, **options):
    return import_gbif('herps', path, data_dir, report, GROUPS, preparation_group,
                       reference='herp', legacy_schema=True, **options)
