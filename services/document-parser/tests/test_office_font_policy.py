"""Font policy coverage and build-time smoke fixtures remain deterministic."""
import importlib.util
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import pytest

ROOT=Path(__file__).resolve().parents[1]


def module(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/'scripts'/f'{name}.py')
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value


def test_font_policy_keeps_originals_before_open_fallbacks():
    root=ET.parse(ROOT/'fonts/60-movo-office-fallbacks.conf').getroot()
    rows={row.findtext('family'):row.findtext('accept/family') for row in root.findall('alias')}
    assert rows['Microsoft YaHei']=='Noto Sans CJK SC'
    assert rows['SimSun']=='Noto Serif CJK SC'
    assert rows['Calibri']=='Carlito' and rows['Cambria']=='Caladea'
    assert all(row.find('prefer') is None for row in root.findall('alias'))


def test_cjk_coverage_checks_ranges_and_missing_characters():
    verifier=module('verify_office_fonts')
    assert verifier.has_glyph('20-7e 4e00-9fff','\u4e2d')
    assert not verifier.has_glyph('20-7e','\u4e2d')


def test_build_verifier_rejects_silent_latin_fallback(monkeypatch):
    verifier=module('verify_office_fonts')
    monkeypatch.setattr(verifier,'match',lambda _: (['DejaVu Sans'],'Regular','font.ttf'))
    with pytest.raises(RuntimeError,match='Required font family missing'):
        verifier.verify()


@pytest.mark.parametrize('extension',['odt','odp'])
def test_conversion_fixtures_have_cjk_bold_and_valid_office_xml(tmp_path,extension):
    smoke=module('verify_office_preview');path=tmp_path/('fixture.'+extension)
    smoke.fixture(path,extension=='odp')
    with ZipFile(path) as archive:
        content=archive.read('content.xml').decode()
        assert smoke.SAMPLE in content and 'font-weight-asian="bold"' in content
        for name in ('content.xml','styles.xml','META-INF/manifest.xml'):ET.fromstring(archive.read(name))
