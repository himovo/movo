"""Exercise real Writer and Impress PDF conversion with CJK and western fallbacks."""
from __future__ import annotations
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile, ZIP_STORED

SAMPLE='\u4e2d\u6587\u5b57\u4f53\u9884\u89c8'
NAMESPACES='''xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"'''
FONTS='''<office:font-face-decls><style:font-face style:name="CJK" svg:font-family="Microsoft YaHei"/><style:font-face style:name="CJKSerif" svg:font-family="SimSun"/><style:font-face style:name="Western" svg:font-family="Calibri"/></office:font-face-decls>'''
PARAGRAPHS=f'''<text:p text:style-name="Regular">{SAMPLE} Office 123</text:p><text:p text:style-name="Bold">{SAMPLE} Bold ABC</text:p><text:p text:style-name="Serif">{SAMPLE} Serif 456</text:p>'''
STYLES='''<style:style style:name="Serif" style:family="paragraph"><style:text-properties style:font-name="Western" style:font-name-asian="CJKSerif" fo:font-size="18pt" style:font-size-asian="18pt"/></style:style><style:style style:name="Regular" style:family="paragraph"><style:text-properties style:font-name="Western" style:font-name-asian="CJK" fo:font-size="20pt" style:font-size-asian="20pt"/></style:style><style:style style:name="Bold" style:family="paragraph"><style:text-properties style:font-name="Western" style:font-name-asian="CJK" fo:font-size="20pt" style:font-size-asian="20pt" fo:font-weight="bold" style:font-weight-asian="bold"/></style:style>'''


def fixture(path, presentation):
    kind='presentation' if presentation else 'text'
    body=f'<draw:page draw:name="Slide1" draw:master-page-name="Default"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="24cm" svg:height="10cm"><draw:text-box>{PARAGRAPHS}</draw:text-box></draw:frame></draw:page>' if presentation else PARAGRAPHS
    content=f'<office:document-content {NAMESPACES} office:version="1.2">{FONTS}<office:automatic-styles>{STYLES}</office:automatic-styles><office:body><office:{kind}>{body}</office:{kind}></office:body></office:document-content>'
    styles=f'<office:document-styles {NAMESPACES} office:version="1.2">{FONTS}<office:styles/><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="16cm"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1"/></office:master-styles></office:document-styles>'
    mime='application/vnd.oasis.opendocument.'+kind
    manifest=f'<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="{mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>'
    with ZipFile(path,'w') as archive:
        archive.writestr('mimetype',mime,compress_type=ZIP_STORED)
        archive.writestr('content.xml',content)
        archive.writestr('styles.xml',styles)
        archive.writestr('META-INF/manifest.xml',manifest)


def verify():
    converter=os.environ.get('MOVO_DOC_PROCESSING_LIBREOFFICE_BIN','/usr/bin/libreoffice')
    with tempfile.TemporaryDirectory(prefix='office-font-smoke-') as directory:
        root=Path(directory)
        for extension in ('odt','odp'):
            source=root/('sample-'+extension+'.'+extension)
            fixture(source,extension=='odp')
            subprocess.run([converter,'--headless','-env:UserInstallation='+(root/('profile-'+extension)).as_uri(),
                '--convert-to','pdf','--outdir',str(root),str(source)],check=True,timeout=90,capture_output=True)
            pdf=source.with_suffix('.pdf')
            if not pdf.is_file():raise RuntimeError('Office preview was not generated: '+extension)
            text=subprocess.check_output(['pdftotext','-enc','UTF-8',str(pdf),'-'],text=True)
            if SAMPLE not in text or 'Office 123' not in text or 'Bold ABC' not in text:
                raise RuntimeError('Office preview text coverage failed: '+extension)
            fonts=subprocess.check_output(['pdffonts',str(pdf)],text=True)
            if any(name not in fonts for name in ('NotoSansCJK','NotoSerifCJK','Carlito','Bold')):
                raise RuntimeError('Office preview did not embed the expected fallback fonts: '+extension)
            print(extension+': CJK, western text and font embedding verified.')


if __name__=='__main__':verify()
