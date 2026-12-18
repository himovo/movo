import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reserveDownloadPath, sanitizeDownloadFilename } from './download_path'

test('same-name downloads reserve distinct files without overwriting existing content', () => {
  const directory = mkdtempSync(join(tmpdir(), 'browser-download-'))
  try {
    const first = reserveDownloadPath(directory, 'sample.txt')
    writeFileSync(first, 'original')
    const second = reserveDownloadPath(directory, 'sample.txt')
    const third = reserveDownloadPath(directory, 'sample.txt')
    assert.equal(second, join(directory, 'sample (1).txt'))
    assert.equal(third, join(directory, 'sample (2).txt'))
    assert.equal(readFileSync(first, 'utf8'), 'original')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('sanitizeDownloadFilename decodes RFC 5987 UTF-8 names, preserves extensions on long names, and infers PDF suffix', () => {
  assert.equal(
    sanitizeDownloadFilename(
      'fallback.bin',
      "attachment; filename=\"fallback.bin\"; filename*=UTF-8''Q4%20Financial%20Report%202026.xlsx",
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ),
    'Q4 Financial Report 2026.xlsx',
  )

  const longName = `${'a'.repeat(220)}.pdf`
  const sanitizedLong = sanitizeDownloadFilename(longName)
  assert.equal(sanitizedLong.length, 180)
  assert.equal(sanitizedLong.endsWith('.pdf'), true)

  assert.equal(
    sanitizeDownloadFilename('invoice-export', '', 'application/pdf; charset=binary'),
    'invoice-export.pdf',
  )
  assert.equal(
    sanitizeDownloadFilename('../bad:name*?.csv'),
    '.._bad_name__.csv'.replace(/^\.+/, ''),
  )
})
