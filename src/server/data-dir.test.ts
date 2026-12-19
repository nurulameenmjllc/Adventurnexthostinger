import { describe, expect, it } from 'vitest'

import { dataDirProblem, hasPublicHtmlSegment, isWithin } from './data-dir'

describe('DATA_DIR safety', () => {
  it('accepts a persistent folder outside public_html and the build folder', () => {
    expect(
      dataDirProblem({
        dataDir: '/home/user/domains/example.com/data',
        dbPath: '/home/user/domains/example.com/data/adventurnext.db',
        filesDir: '/home/user/domains/example.com/data/files',
        clientDir: '/home/user/domains/example.com/public_html/build',
      }),
    ).toBeNull()
  })

  it('rejects DATA_DIR inside public_html, including through .. segments', () => {
    expect(
      dataDirProblem({
        dataDir: '/home/user/domains/example.com/public_html/data',
        clientDir: '/home/user/domains/example.com/public_html/build',
      }),
    ).toMatch(/DATA_DIR must point outside public_html/)

    expect(
      dataDirProblem({
        dataDir: '/home/user/domains/example.com/data/../public_html/data',
        clientDir: '/home/user/domains/example.com/public_html/build',
      }),
    ).toMatch(/DATA_DIR must point outside public_html/)

    expect(dataDirProblem({ dataDir: '/home/user/domains/example.com/Public_HTML' })).toMatch(/outside public_html/)
  })

  it('rejects DATA_DIR equal to or inside the static build folder', () => {
    expect(
      dataDirProblem({
        dataDir: '/home/user/site/build/data',
        clientDir: '/home/user/site/build',
      }),
    ).toMatch(/DATA_DIR must point outside the static build folder/)
    expect(
      dataDirProblem({
        dataDir: '/home/user/site/build',
        clientDir: '/home/user/site/build',
      }),
    ).toMatch(/DATA_DIR must point outside the static build folder/)
  })

  it('checks DB_PATH and FILES_DIR too', () => {
    expect(
      dataDirProblem({
        dataDir: '/home/user/site/data',
        dbPath: '/home/user/site/public_html/adventurnext.db',
        clientDir: '/home/user/site/public_html/build',
      }),
    ).toMatch(/DB_PATH must point outside public_html/)

    expect(
      dataDirProblem({
        dataDir: '/home/user/site/data',
        filesDir: '/home/user/site/public_html/files',
        clientDir: '/home/user/site/public_html/build',
      }),
    ).toMatch(/FILES_DIR must point outside public_html/)
  })

  it('does not reject a folder whose name only contains public_html as a prefix', () => {
    expect(hasPublicHtmlSegment('/home/user/site/public_html_backup/data')).toBe(false)
    expect(
      dataDirProblem({
        dataDir: '/home/user/site/public_html_backup/data',
        clientDir: '/home/user/site/public_html/build',
      }),
    ).toBeNull()
  })

  it('recognises nested and equal paths', () => {
    expect(isWithin('/a/b/c', '/a/b')).toBe(true)
    expect(isWithin('/a/b', '/a/b')).toBe(true)
    expect(isWithin('/a/bc', '/a/b')).toBe(false)
    expect(isWithin('/a/b', '/a/b/c')).toBe(false)
  })
})
