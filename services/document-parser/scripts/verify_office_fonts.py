"""Fail builds when office fallback families, CJK glyphs or bold faces are missing."""
from __future__ import annotations
import subprocess

FAMILIES = ('Noto Sans CJK SC','Noto Serif CJK SC','Liberation Sans','Liberation Serif','Liberation Mono','Carlito','Caladea','DejaVu Sans')
ALIASES = {'\u5fae\u8f6f\u96c5\u9ed1':'Noto Sans CJK SC','\u5b8b\u4f53':'Noto Serif CJK SC','Microsoft YaHei':'Noto Sans CJK SC','SimHei':'Noto Sans CJK SC','SimSun':'Noto Serif CJK SC',
           'Calibri':'Carlito','Cambria':'Caladea','Arial':'Liberation Sans','Times New Roman':'Liberation Serif','Courier New':'Liberation Mono'}
CJK_SAMPLE = '\u4e2d\u6587\u5b57\u4f53\u9884\u89c8'


def match(pattern):
    output=subprocess.check_output(['fc-match','--format=%{family}\t%{style}\t%{file}\n',pattern],text=True).strip()
    family,style,path=output.split('\t',2)
    return family.split(','),style,path


def has_glyph(charset, character):
    value=ord(character)
    for entry in charset.split():
        bounds=entry.split('-',1)
        if int(bounds[0],16)<=value<=int(bounds[-1],16):return True
    return False


def verify():
    for name in FAMILIES:
        families,_,_=match(name)
        if name not in families:raise RuntimeError('Required font family missing: '+name)
    for name in FAMILIES[:2]:
        for style in ('Regular','Bold'):
            families,actual,path=match(name+':style='+style)
            if name not in families or (style=='Bold' and 'bold' not in actual.lower()):
                raise RuntimeError('Required font weight missing: '+name+' '+style)
            charset=subprocess.check_output(['fc-query','--format=%{charset}\n',path],text=True)
            if not all(has_glyph(charset,char) for char in CJK_SAMPLE):
                raise RuntimeError('CJK glyph coverage missing: '+name+' '+style)
    for source,target in ALIASES.items():
        families,_,_=match(source)
        # An explicitly installed original font takes precedence over our fallback.
        if source not in families and target not in families:
            raise RuntimeError('Unexpected font fallback: '+source+' -> '+','.join(families))
    print('Office font families, CJK regular/bold glyph coverage and substitutions verified.')


if __name__=='__main__':verify()
