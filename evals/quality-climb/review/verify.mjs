// Run against the built hub file. Playwright intercepts every request, including
// submissions, so this test cannot change a published review.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { chromium } from "playwright"

const html = readFileSync(process.argv[2], "utf8")
assert.match(html, /data-sync="hub"/)
const url = "https://review.invalid/"
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1140, height: 800 } })
  const errors = []
  const receipts = []
  let submissions = 0
  page.on("pageerror", error => errors.push(error.message))
  await page.route("**/*", route => {
    const request = route.request()
    if (request.url() === url) return route.fulfill({ body: html, contentType: "text/html" })
    if (request.url() !== url + "api/reviews") {
      errors.push(request.url())
      return route.abort()
    }
    if (request.method() === "GET") return route.fulfill({ json: { ok: true, receipts } })
    if (++submissions === 1) return route.fulfill({ status: 503, json: { ok: false } })
    receipts.push(request.postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })
  const button = name => page.getByRole("button", { name, exact: true })
  const click = name => button(name).click()
  const note = page.getByRole("textbox", { name: "Optional note" })

  await page.goto(url)
  await click("Start batch")
  await click("B only")
  assert.equal(await page.locator(".pane:visible").count(), 1)
  await click("Both")
  await note.fill("Example note")
  await click("Prefer B")
  await page.reload()
  await click("Resume batch")
  assert.match(await page.locator(".prompt").innerText(), /2 of 5/)
  await click("Review 1/5")
  assert.ok(await button("Submit 5 choices").isDisabled())
  await page.locator(".task").first().click()
  assert.equal(await note.inputValue(), "Example note")
  for (const vote of ["Prefer A", "Tie", "Neither", "Prefer B", "Prefer A"]) await click(vote)
  assert.equal(submissions, 0)
  await click("Submit 5 choices")
  await click("Retry")
  await button("Back to queue").waitFor()
  assert.equal(receipts.length, 1)
  assert.deepEqual(receipts[0].pairs.map(p => p.preference), ["A", "Tie", "Neither", "B", "A"])
  assert.equal(receipts[0].pairs[0].comment, "Example note")
  await page.reload()
  const group = id => page.locator('.group[data-batch="' + id + '"]')
  await group("systems").click()
  await click("View results")
  await page.locator(".task").first().click()
  assert.equal(await page.locator(".votes").count(), 0)
  await click("Queue")

  const groups = page.locator(".group")
  const size = await groups.count()
  const catalog = JSON.parse(await page.locator("#catalog").textContent())
  assert.equal(size, catalog.length)
  assert.equal(size, 32)
  const routes = {
    "gr-relay": [["register", "start", "runners", "start", "bibs", "start", "collect", "start"], []],
    "gr-proof": [[], ["checks", "print"]],
    "gr-pottery": [[], ["branches", "receipt", "timing", "shelves", "packing", "returns", "missing", "damaged"]],
    "gr-labels": [["margins", "test"], ["margins", "task"]],
    "gr-seeds": Array(2).fill(["sizes", "exchange", "symbols", "label"]),
    "rd-returns": [[], ["wet"]],
  }
  for (const width of [1140, 390]) {
    await page.setViewportSize({ width, height: 800 })
    for (let batch = 0; batch < size; batch++) {
      await group(catalog[batch].id).click()
      await page.locator(".detail .task").first().click()
      for (let pair = 0; pair < 5; pair++) {
        await page.locator(".steps button").nth(pair).click()
        await page.evaluate(async () => {
          await document.fonts.ready
          await Promise.all(Array.from(document.images, image => image.decode()))
        })
        const issues = await page.evaluate(() => {
          const targets = document.querySelectorAll(".panes, .pane, .controls, .question, .reviewbar")
          return [
            ...Array.from(targets).filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.className),
            ...Array.from(document.querySelectorAll('[role="alert"]'), el => el.textContent),
          ]
        })
        assert.deepEqual(issues, [], JSON.stringify({ width, batch, pair, issues }))
        assert.equal(await page.locator(".pane:visible:has([data-block-id])").count(), 2)
        // A child list drawn below the callout would make these alternatives identical.
        const { id, A, B } = catalog[batch].pairs[pair]
        const expected = [A, B].map(({ doc }) => Object.values(doc.blocks)
          .filter(block => block.type === "callout").flatMap(block => block.children))
        const rendered = await page.locator(".pane").evaluateAll(panes =>
          panes.map(pane => Array.from(pane.querySelectorAll("aside [data-block-id]"), el => el.dataset.blockId)))
        assert.deepEqual(rendered, expected)
        // A title-only comparison still announces the tone to screen readers.
        for (const [i, option] of [A, B].entries()) {
          const pane = page.locator(".pane").nth(i)
          if (routes[id]) {
            const neighbor = page.locator(".pane").nth(1 - i).locator("[data-chapter]:visible")
            const original = await neighbor.getAttribute("data-chapter")
            for (const target of routes[id][i]) {
              const link = pane.locator('[data-jump="' + target + '"]:visible')
              assert.equal(await link.count(), 1, id + " to " + target)
              if (width === 390) await link.press("Enter")
              else await link.click()
              assert.ok(await pane.locator('[data-block-id$="-at-' + target + '"]:focus').isVisible(), target)
              assert.equal(await pane.locator("[data-chapter]:visible").count(), 1)
              assert.equal(await neighbor.getAttribute("data-chapter"), original)
              assert.equal(page.url(), url)
            }
          }
          const heads = await pane.locator('[data-callout-titled="true"] > [data-callout-head]').evaluateAll(nodes =>
            nodes.map(head => {
              const label = head.querySelector("[data-callout-label]")
              const title = head.querySelector("[data-callout-title]")
              return {
                label: label.getBoundingClientRect().width > 1,
                icon: head.querySelector("[data-callout-icon]").getBoundingClientRect().width > 0,
                separator: getComputedStyle(title, "::before").display !== "none",
                title: title.getBoundingClientRect().width > 1 && Number(getComputedStyle(title).fontWeight) >= 600,
              }
            }))
          const standard = option.calloutHeading !== "title"
          if (!standard) {
            assert.equal(heads.length, 1)
            const callout = Object.values(option.doc.blocks).find(block => block.type === "callout")
            const tone = callout.props.tone
            const label = tone[0].toUpperCase() + tone.slice(1)
            const header = pane.locator("[data-callout-head]")
            assert.equal(await header.locator("[data-callout-label]").textContent(), label)
            assert.ok((await header.ariaSnapshot()).includes(label))
            assert.equal(await header.locator("[data-callout-title]").innerText(), callout.props.title)
          }
          for (const head of heads) assert.deepEqual(head, { label: standard, icon: standard, separator: standard, title: true })
          const tasks = Object.values(option.doc.blocks).filter(b => b.type === "list-item" && typeof b.props.checked === "boolean")
          if (tasks.length) {
            const states = await pane.getByRole("checkbox").evaluateAll(nodes =>
              nodes.map(node => [node.getAttribute("aria-checked"), node.getAttribute("aria-disabled")]))
            assert.deepEqual(states, tasks.map(b => [String(b.props.checked), "true"]))
          }
          for (const block of Object.values(option.doc.blocks)) {
            if (block.type !== "code") continue
            for (const { note } of block.props.annotations ?? []) {
              assert.ok(await pane.locator("[data-annotation-note]:visible").filter({ hasText: note }).count())
            }
          }
        }
      }
      await click("Queue")
    }
  }
  // Restore the checkpoint out of order. An earlier gap still needs a submission.
  const fake = ({ id, revision, pairs }) => ({
    batch: id, revision, pairs: pairs.map(({ id }) => ({ id, preference: "Tie", comment: "" })),
  })
  await page.evaluate(() => localStorage.clear())
  receipts.splice(0, receipts.length, ...catalog.slice(1, 23).map(fake))
  await page.reload()
  await button("Start batch").waitFor()
  assert.match(await page.locator(".total").innerText(), /110 of 160 complete · 50 left/)
  receipts.unshift(fake(catalog[0]))
  const posts = submissions
  for (const width of [1140, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await page.reload()
    const total = page.locator(".total")
    assert.match(await total.innerText(), /115 of 160 complete · 45 left/)
    assert.match(await total.innerText(), /23 of 32 batches done · 45 available/)
    assert.equal(await groups.first().getAttribute("data-batch"), catalog[23].id)
    await click("Backlog")
    assert.equal(await page.locator(".topic").count(), 9)
    assert.equal(await page.locator(".decision").count(), 45)
    await page.locator(".topic > summary").first().click()
    await page.locator(".decision summary").first().click()
    assert.match(await page.locator(".decision").first().innerText(), /orchard-crates/)
    await click("Open batch 24")
    assert.match(await page.locator(".detail").innerText(), /Batch 24 of 32/i)
    assert.ok(await button("Start batch").isVisible())
    await click("Implementation")
    assert.match(await page.locator(".inventory").innerText(), /zero comparisons/)
    assert.match(await total.innerText(), /115 of 160 complete · 45 left/)
    assert.equal(await button("Start batch").count(), 0)
    await click("Batches")
    assert.equal(await page.locator(".batch-progress", { hasText: "5 of 5 done" }).count(), 23)
    assert.equal(await groups.count(), 32)
  }
  assert.equal(posts, submissions)
  for (const batch of catalog.slice(23)) {
    assert.equal(await page.locator(".group[aria-pressed=true]").getAttribute("data-batch"), batch.id)
    await click("Start batch")
    for (const [i, pair] of batch.pairs.entries()) {
      if (i === 2) {
        await page.reload()
        await click("Resume batch")
      }
      assert.equal(await page.locator(".prompt h1").textContent(), pair.question)
      await click("Tie")
    }
    await click("Submit 5 choices")
    await click("Back to queue")
    assert.deepEqual(receipts.at(-1), fake(batch))
  }
  await page.reload()
  assert.match(await page.locator(".total").innerText(), /160 of 160 complete · 0 left/)
  assert.deepEqual(receipts, catalog.map(fake))
  assert.equal(submissions, posts + 9)
  assert.equal(await button("Start batch").count(), 0)
  assert.deepEqual(errors, [])
  console.log("Verified %d comparisons at two widths, draft recovery, retry and completed reviews.", size * 5)
} finally {
  await browser.close()
}
