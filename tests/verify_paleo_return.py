"""Read the actual paired Atlas packages back against a pinned scientific return."""
import argparse
import gzip
import hashlib
import json
from collections import Counter
from itertools import accumulate
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from importer import gbif, paleontology as paleo
from importer.paleo_return import verify, card, restored_card, COUNTY, OWNER
from importer.paleo_audit import digest, distance, read_csv


def packaged(read, prefix, detailed=False):
    schema = json.loads(read('data/records.json'))['paleontology']
    labels = schema['labels']
    if prefix:
        assert schema['locationMode'] == 'precise'
    for key, group in schema['groups'].items():
        count = mapped = 0
        for file in group['files']:
            blob = read('data/paleontology/' + file)
            assert file == prefix + hashlib.sha256(blob).hexdigest()[:24] + '.json.gz'
            strings, rows, postings = json.loads(gzip.decompress(blob))
            assert len(postings) == 4
            if detailed:
                assert labels[-7:] == list(paleo.AUDIT_LABELS)
                indexed = {k: set(accumulate(ds)) for k, ds in postings[0]}
                expected = {}
                for i, row in enumerate(rows):
                    for term in row[-5:-1]:
                        if term:
                            assert i in indexed[term]
                    if row[-2]:
                        expected.setdefault(row[-2], set()).add(i)
                for term, matches in expected.items():
                    assert matches == indexed[term], strings[term]
            for num, x, y, obj, eng, method, *cols in rows:
                assert len(cols) == len(labels) and (x is None) == (y is None)
                count += 1
                mapped += int(x is not None)
                gb = obj['gbif'] if isinstance(obj, dict) else obj
                pos = None if x is None else (x, y)
                # All 51 source fields plus the type payload and English name must be invariant.
                core = [num, key, obj, strings[eng], [strings[i] for i in cols[:51]]]
                yield gb, pos, strings[method], hashlib.sha256(json.dumps(core).encode()).digest(), \
                    [strings[i] for i in cols[51:]], key, num
        assert (count,mapped) == (group['count'],group['mapped'])


def check(project, release, companion):
    pins = json.loads((release/'policy.json').read_bytes())
    m, raw, returned = verify(project, pins)
    assert digest(companion) == pins['verbatimSHA256']
    main, alt = ROOT/'dist', ROOT/'.local/atlas-precise'
    with gzip.open(paleo.AUDIT) as handle:
        ledger=json.load(handle)
    restored = set(ledger.get('restored', []))
    if restored:
        with gzip.open(release/paleo.AUDIT.name) as handle:
            frozen = json.load(handle)
        assert len(restored) == 25 and set(ledger['entries']) - restored == set(frozen['entries'])
        for gb, entry in frozen['entries'].items():
            assert entry == ledger['entries'][gb] and frozen['cards'][entry[3]] == ledger['cards'][entry[3]]
    else:
        assert digest(paleo.AUDIT) == digest(release/paleo.AUDIT.name)
    current = json.loads((main/'data/records.json').read_bytes())['paleontology']
    precise = json.loads((alt/'data/records.json').read_bytes())['paleontology']
    assert precise['basePaleontology'] == paleo.fingerprint(current)
    assert current.get('sharedNumbers') == precise.get('sharedNumbers')
    with zipfile.ZipFile(release/'rollback/encumbered.zip') as z:
        original_base = json.loads(z.read('atlas/data/records.json'))['paleontology']
        assert paleo.fingerprint(original_base)==m['basePaleontology']
        for key, group in original_base['groups'].items():
            assert current['groups'][key]['files'][:len(group['files'])] == group['files']
    with zipfile.ZipFile(release/'rollback/precise.zip') as z:
        previous = {gb: (p,h) for gb,p,_,h,*_ in packaged(lambda f: z.read('atlas/'+f), 'precise-')}
    base = {gb:(p,h) for gb,p,_,h,*_ in packaged(lambda f: (main/f).read_bytes(), '')}
    records = {gb:(p,method,h,vals,group,n) for gb,p,method,h,vals,group,n in
               packaged(lambda f: (alt/f).read_bytes(), 'precise-', True)}
    assert len(previous) == 84284 and not restored.intersection(previous)
    assert records.keys() == base.keys() == previous.keys() | restored
    assert ledger['returnSHA256']==m['returnSHA256'] and ledger['checkpoint']==m['checkpoint']
    assert ledger['basePaleontology']==m['basePaleontology'] and ledger['rawSHA256']==m['rawSHA256']
    assert ledger['verbatimSHA256']==pins['verbatimSHA256']
    names = {r['gbifID']:r['catalogNumber'] for r in read_csv(raw)}
    _, sources = gbif.read_verbatim(companion,names,details=True,collection='paleontology')
    assert len(names)==len(sources)==84309
    counts=Counter()
    actions=Counter()
    layers=Counter()
    states=Counter()
    excluded=Counter()
    prior=Counter()
    by_status=Counter()
    unique=set()
    hidden=set()
    supplied=[]
    public_links=set()
    catalogues=Counter(names.values())
    shared={gb for gb,n in names.items() if catalogues[n]>1}
    if restored:
        assert set(current['sharedNumbers']) == shared == restored | {'1271968507'}
    with gzip.open(returned,'rt',encoding='utf-8') as stream:
        for i,(original,line) in enumerate(zip(read_csv(raw),stream,strict=True),2):
            r=json.loads(line)
            gb=original['gbifID']
            status=r['status']
            action=r['internalDisplay']
            s=r['selection']
            counts['raw']+=1
            actions[action]+=1
            states[status]+=1
            assert r['sourceRow']==i and all(original[k]==r[k] for k in (
                'gbifID','occurrenceID','catalogNumber','verbatimLocality'))
            src=sources.pop(gb)
            assert not gbif.restricted(original) and not gbif.restricted(src)
            assert all(d.get('hasGeospatialIssues','').lower()!='true' for d in (src,original))
            if action=='no_card':
                assert r['atlasTarget']=='collection'
                excluded[status]+=1
                layers['excluded']+=1
                if not restored:
                    assert gb not in records and gb not in ledger['entries']
                    continue
                assert gb in restored
                action = 'use_selected' if s else 'unmapped'
            else:
                assert r['atlasTarget']=='specimen' and gb not in restored
            pos,method,core,details,layer,n=records.pop(gb)
            assert core==base[gb][1] and n==original['catalogNumber']
            if gb in shared and restored:
                assert current['sharedNumbers'][gb]==r['occurrenceID']
            if gb not in restored:
                assert core==previous[gb][1]
                layers[layer]+=1
            assert (original['typeStatus'].casefold()=='holotype')==(layer=='types')
            counts['searchable']+=1
            assert ledger['entries'][gb][:3]==[i,r['occurrenceID'],n]
            converted=ledger['cards'][ledger['entries'][gb][3]]
            expected = restored_card(r, original) if gb in restored else card(r)
            assert converted==expected and details==converted[2:] and method==converted[1]
            note,refs,place,parent,aliases,pair,info=details
            meta=json.loads(info)
            assert note and place==r['interpretedLocality'] and parent==r['parentLocality']
            assert all(alias in aliases for alias in r['aliases'])
            assert meta['status']==status and meta['scope']==r['scope'] and meta['confidence']==r['confidence']
            assert bool(meta.get('conflict'))==r['disputed']
            assert not set(meta)-{'status','scope','confidence','conflict','area','method','radius','evidence','unmapped'}
            counts['disputed']+=int(r['disputed'])
            approved={}
            for source in r['sources']:
                if source['showOnCard']:
                    approved.setdefault(source['url'],source['title'])
            assert json.loads(refs or '[]')==[[title,url] for url,title in approved.items()]
            public_links.update(approved)
            counts['cardsWithCitations']+=int(bool(approved))
            assert not any(t in ' '.join(details) for t in ('Institutional and release review pending',
                           'Internal research only', '"budgetOrReason":', '"releaseReview":',
                           '"supersedes":', '"showOnCard":'))
            if action=='unmapped':
                assert pos is None and converted[0] is None and not (pair or method) and meta['unmapped']
                assert 'radius' not in meta and 'area' not in meta
                if s:
                    assert status=='provisional' and s['radiusM'] is None
                    hidden.add((s['longitude'],s['latitude']))
                    assert all(str(s[k]) not in ' '.join(details) for k in ('latitude','longitude')),gb
                else:
                    assert status=='unresolved'
                counts['suppressedBaseMarkers']+=int(base[gb][0] is not None)
            else:
                assert status!='unresolved' and not meta.get('unmapped') and approved
                assert pos==(s['longitude'],s['latitude']) and pair==f'{s["latitude"]}, {s["longitude"]}'
                assert meta.get('radius')==s['radiusM'] and s['datum']=='WGS84'
                assert (s['radiusM'] is None)==(gb in (OWNER,'1271996778'))
                if action=='keep_base':
                    assert gb=='1271996778' and pos==base[gb][0]
                else:
                    assert action=='use_selected' and paleo.lookup_allowed(original,src)
                    assert list(pos)==converted[0]
                if list(pos)==pins['suppliedLonLat']:
                    supplied.append(gb)
                    assert 'owner supplied' in note and status=='provisional' and n=='84'
                if gb==COUNTY:
                    assert status=='provisional' and list(pos)==pins['countyLonLat'] and s['radiusM']==24000
                    assert 'County' in method and 'masks' in note and 'mcz.harvard.edu' not in refs
                unique.add(pos)
                counts['mapped']+=1
            by_status[status+('Mapped' if pos else 'Unmapped')]+=1
            if gb in restored:
                prior['restored']+=1
                continue
            was=previous[gb][0]
            if not was or not pos:
                prior['added' if pos else 'removed' if was else 'stillUnmapped']+=1
            else:
                prior['samePoint' if was==pos else 'moved']+=1
                prior['movedAtLeast50km']+=int(distance(was,pos)>=50000)
    assert not records and not sources and supplied==[OWNER]
    assert actions==m['internalDisplay'] and states==Counter(m['dispositions']) and layers==m['occurrencesByLayer']
    assert counts['raw']==84309 and counts['mapped']==(83389 if restored else 83365)
    assert counts['searchable']==84284+len(restored) and counts['disputed']==(6773 if restored else 6767)
    assert sum(excluded.values())==25 and not unique.intersection(hidden)
    return dict(counts,uniquePositions=len(unique),uniqueCitations=len(public_links),
                sourceNoCardByStatus=excluded,cardStatus=by_status,sourceActions=actions,sourceStatus=states,
                sourceLayers=layers,unmappedCandidatePositions=len(hidden),comparedWithPreviousPrecise=prior)


if __name__=='__main__':
    if not __debug__:
        sys.exit('Run without -O to validate the release')
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ('project','release','companion'):
        parser.add_argument(key,type=Path)
    parser.add_argument('--output',type=Path,help='Write a new report outside the sealed release')
    args=parser.parse_args()
    result=check(args.project,args.release,args.companion)
    text=json.dumps(result,indent=2)
    if args.output:
        assert not args.output.resolve().is_relative_to(args.release.resolve())
        args.output.write_text(text+'\n',encoding='utf-8')
    print(text)
