"""Office previews select the production application instead of tooling shims."""
from pathlib import Path
from app.integrations.converters import libreoffice as converter


def test_explicit_converter_setting_has_priority(monkeypatch):
    monkeypatch.setattr(converter.settings,'libreoffice_bin','/configured/soffice')
    assert converter.find_soffice()=='/configured/soffice'


def test_macos_prefers_installed_application_over_path_shim(monkeypatch):
    monkeypatch.setattr(converter.settings,'libreoffice_bin','')
    monkeypatch.setattr(converter.sys,'platform','darwin')
    monkeypatch.setattr(Path,'exists',lambda _:True)
    monkeypatch.setattr(Path,'is_file',lambda _:True)
    monkeypatch.setattr(converter.shutil,'which',lambda _:'/tools/LibreOfficeDev/soffice')
    assert converter.find_soffice()=='/Applications/LibreOffice.app/Contents/MacOS/soffice'


def test_linux_keeps_path_based_converter(monkeypatch):
    monkeypatch.setattr(converter.settings,'libreoffice_bin','')
    monkeypatch.setattr(converter.sys,'platform','linux')
    monkeypatch.setattr(converter.shutil,'which',lambda _:'/usr/bin/soffice')
    assert converter.find_soffice()=='/usr/bin/soffice'
