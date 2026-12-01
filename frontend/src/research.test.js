// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Pages under /research/ are static files copied from frontend/public by Vite
// and served by the Go server. scripts/publish_research.py adds new studies.
const researchDir = fileURLToPath(new URL('../public/research/', import.meta.url))

describe('research pages', () => {
  it('lists every published study and each study links back to /research/', () => {
    const index = readFileSync(join(researchDir, 'index.html'), 'utf8')
    const studies = readdirSync(researchDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)

    expect(studies).toContain('eda-inicial')
    for (const slug of studies) {
      expect(index).toContain(`href="/research/${slug}/"`)
      const page = readFileSync(join(researchDir, slug, 'index.html'), 'utf8')
      expect(page).toContain('href="/research/"')
    }
  })
})