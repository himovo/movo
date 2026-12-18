from openpyxl import Workbook, load_workbook

from app.integrations.converters import libreoffice as converter


def test_preview_preserves_merged_header_and_limits_column_width(tmp_path):
    source = tmp_path / "report.xlsx"
    workbook = Workbook()
    sheet = workbook.active
    sheet.merge_cells("A1:C1")
    sheet["A1"] = "Report"
    sheet["C2"] = 42
    sheet.column_dimensions["B"].width = 120
    workbook.save(source)
    original = source.read_bytes()

    preview = converter._prepare_source_for_pdf_preview(source, tmp_path)

    prepared = load_workbook(preview).active
    assert "A1:C1" in prepared.merged_cells
    assert prepared["A1"].value == "Report"
    assert prepared["C2"].value == 42
    assert prepared.column_dimensions["B"].width == converter.SPREADSHEET_PREVIEW_MAX_COLUMN_WIDTH
    assert source.read_bytes() == original
