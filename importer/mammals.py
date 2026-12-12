"""CM Mammals. Only show material groups actually present in the export."""

import re

from .gbif import import_gbif


GROUPS = {
    'skin': 'Skins', 'skeleton': 'Skeletons', 'skull': 'Skulls', 'fluid': 'Fluid specimens',
    'tissue': 'Tissues', 'mount': 'Mounts', 'other': 'Other / unspecified', 'types': 'Types',
}


def preparation_group(text):
    primary = re.split(r'[;,]', text.casefold(), maxsplit=1)[0]
    for key, terms in (
        ('mount', ('mount', 'taxiderm')),
        ('skin', ('skin', 'hide', 'pelt')),
        ('skeleton', ('skeleton', 'skeletal')),
        ('skull', ('skull', 'cranium', 'crania')),
        ('fluid', ('fluid', 'alcohol', 'ethanol', 'formalin')),
        ('tissue', ('tissue',)),
    ):
        if any(term in primary for term in terms):
            return key
    return 'other'


def import_mammals(path, data_dir, report, **options):
    return import_gbif('mammals', path, data_dir, report, GROUPS, preparation_group,
                       reference='mammal', omit_empty=True, **options)
