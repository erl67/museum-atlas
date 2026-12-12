"""Material filters for the CM fossil, mollusk and herbarium datasets."""

import re
from functools import partial

from .gbif import import_gbif


def material_rules(rules):
    # Match the first material mentioned in a compound description.
    pattern = re.compile('|'.join(fr'(?P<{key}>\b(?:{terms}))' for key, terms in rules.items()), re.I)

    def classify(text):
        match = pattern.search(text)
        return match.lastgroup if match else 'other'

    return classify


bone_group = material_rules({
    'skeleton': r'skelet|skel\b',
    'whole': r'whole\b|complete (?:fish|specimen|animal)',
    'skull': r'skull|crani|braincase|palat|frontal|parietal|pterygoid|occipital|nasal|quadrate',
    'jaw': r'jaw|maxill|max\b|premax|mandib|mand\b|dentary|dentaries|splenial|ramus|rami\b|symphy',
    'teeth': r'tooth|teeth|incisor|canine|tusk|(?:pre)?molar|[lr]?(?:d?[pmic]|dp)[/#?1-9]|dental',
    'axial': r'vert(?:ebr|\b)|centrum|centra\b|rib|sacr|cervical|caudal|lumbar|neural (?:arch|spine)',
    'limb': r'limb|leg|foot|feet|hand|arm\b|pelv|scapul|ilium|ischi|pubis|humer|radius|uln|fem|tibi|fibul|'
            r'astragal|calcane|phal|(?:meta)?(?:carp|tars)|ungual|claw|patella|ankle|toe\b',
    'armor': r'armor|armour|scute|osteoderm|scale|shell|carapace|plastron|plate',
})


def vertebrate_group(text):
    if re.search(r'\bcast:\s*yes\b|^(?:cast\b(?!:)|model|replica)', text.strip(), re.I):
        return 'cast'
    return bone_group(text)


plant_group = material_rules({
    'fern': r'fern|frond|pinnul|pinna|rachis|rachi[ds]',
    'leaf': r'lea[fv]|foliage|needle|petiol|blade',
    'pith': r'pith',
    'bark': r'bark|cortex',
    'wood': r'wood|trunk|log\b|stump|xylem',
    'stem': r'stem|branch|twig|shoot|axis|axes|stalk',
    'root': r'root|rhizom',
    'seed': r'seed|fruit|cone|strobil|spore|flower|pollen|sporang|ovule|reproductive',
})


def mollusk_group(text):
    text = text.strip().lower()
    if 'slide' in text:
        return 'slide'
    dry = re.search(r'\b(?:d|dry|dy|ddy)\b', text)
    fluid = re.search(r'\b(?:a|alc|alcohol|wet|etoh|ethanol)\b', text)
    if dry and fluid:
        return 'mixed'
    return 'dry' if dry else 'alcohol' if fluid else 'other'


def collection(slug, code, groups, classify):
    return partial(import_gbif, slug, groups={**groups, 'other': 'Other / unspecified', 'types': 'Types'},
                   classify=classify, reference=slug.removesuffix('s'), places_reference='gbif',
                   collection_code=code, omit_empty=True)


COLLECTIONS = {
    'paleontology': collection('paleontology', 'VertPaleo', {
        'teeth': 'Teeth', 'jaw': 'Jaws', 'skull': 'Skull material', 'skeleton': 'Skeletons',
        'axial': 'Vertebrae and ribs', 'limb': 'Limbs and girdles', 'armor': 'Armor, scales and shells',
        'whole': 'Whole specimens', 'cast': 'Casts and models',
    }, vertebrate_group),
    'paleobotany': collection('paleobotany', 'Paleobotany', {
        'fern': 'Ferns and fronds', 'leaf': 'Leaves', 'stem': 'Stems and branches', 'pith': 'Pith casts',
        'bark': 'Bark', 'wood': 'Wood', 'root': 'Roots', 'seed': 'Reproductive material',
    }, plant_group),
    'mollusks': collection('mollusks', 'Mollusks', {
        'dry': 'Dry', 'alcohol': 'Alcohol', 'mixed': 'Alcohol and dry', 'slide': 'Microscope slides',
    }, mollusk_group),
    'botany': collection('botany', 'Botany', {'ethanol': 'In ethanol'},
                         lambda text: 'ethanol' if 'ethanol' in text.casefold() else 'other'),
}
