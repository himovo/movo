# Office preview fonts

The document-processing image explicitly installs these Debian font packages:

| Package | Purpose |
| --- | --- |
| `fonts-noto-cjk` | CJK sans-serif and serif families, including regular and bold |
| `fonts-wqy-zenhei` | Additional Chinese fallback |
| `fonts-liberation2` | Arial, Times New Roman and Courier New alternatives |
| `fonts-crosextra-carlito` | Calibri alternative |
| `fonts-crosextra-caladea` | Cambria alternative |
| `fonts-dejavu-core` | General western text and symbol coverage |

`60-movo-office-fallbacks.conf` defines fallback families for common Office and
macOS font names, including localized Chinese family names. The `accept` rules
place alternatives after the requested family, so an installed original remains
preferred. Referencing a proprietary font name in this mapping does not ship its
font file. The image does not add Microsoft or other proprietary fonts; retain
the distribution's package copyright/license metadata.

FangSong and KaiTi map to a readable CJK serif fallback rather than reproducing
their calligraphic shapes. Font substitution can change line wrapping, slide
layout and pagination. Rare glyphs and custom symbols are not guaranteed.

Image builds run `verify_office_fonts.py` and `verify_office_preview.py` before
installing the heavy parsing dependencies. Missing families, CJK glyph coverage,
bold faces, or incorrect Office-to-PDF fallback embedding fail the build.
The conversion smoke check uses synthetic ODT and ODP files containing CJK sans,
CJK serif, western text and bold. It does not upload customer documents.

Reusing a prebuilt system-dependency image still requires that image to satisfy
these checks. Existing cached previews are not rewritten by building a new
image; use the preview regeneration action after deployment.
