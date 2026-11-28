"""Extract credited preparators from the catalogue's taxidermy field notes."""

import re


CREDIT = re.compile(
    r'\b(?:preparator\s*:\s*|(?:re)?mounted\s+(?:in\s+(?:[a-z]{3,9}\s+)?\d{4,5}\s*,?\s*)?by\s+'
    r'|remounted\s+in\s+\d{4}\s+(?=(?-i:[A-Z])))',
    re.IGNORECASE,
)
# A period after an initial or a suffix in a joint credit is part of the name.
END_OF_CREDIT = re.compile(
    r'[,;\n](?!\s*Jr\b)|(?<!\b[A-Z])(?<!\bJr)\.(?=\s|$)|'
    r'(?<=\bJr)\.(?!\s+and\b)|\b(?:from|remounted)\b|\d',
    re.IGNORECASE,
)


def preparator_names(notes):
    names = {}
    for match in CREDIT.finditer(notes):
        tail = notes[match.end():]
        # The same preparator is also entered with the suffix before his surname.
        tail = re.sub(r'^Edward,\s*Jr\.\s+McGuire\b', 'Edward McGuire, Jr.', tail, flags=re.IGNORECASE)
        credit = END_OF_CREDIT.split(tail, maxsplit=1)[0].strip(' .,:;')
        for name in re.split(r'\s+and\s+', credit, flags=re.IGNORECASE):
            name = ' '.join(name.split()).rstrip('.')
            name = re.sub(r'(?<=\s)([a-z])\.?(?=\s)', lambda initial: initial[1].upper() + '.', name, flags=re.IGNORECASE)
            name = re.sub(r',?\s+Jr$', ', Jr.', name, flags=re.IGNORECASE)
            name = re.sub(r'\bMcguire\b', 'McGuire', name, flags=re.IGNORECASE)
            if len(name.split()) >= 2 and name[0].isupper():
                names.setdefault(name.casefold(), name)
    return ' and '.join(names.values())
