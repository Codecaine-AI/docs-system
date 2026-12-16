import { expect, test } from "bun:test"
import { COMPONENT_MICRO_CARDS, renderCoreAuthoringGuideXml } from "../../../packages/docs-mcp/src/authoring-guide"
import { loadGuidance } from "../../../packages/docs-mcp/src/guidance"
import { INSTRUCTIONS } from "../../../packages/docs-mcp/src/instructions"
import { sources } from "./run"

// Check the material writers can actually receive. A block name, number or
// short answer can occur naturally. Look for a whole prompt or answer key.
test("the writing guide keeps evaluation materials out of startup, cards and references", async () => {
  const guide = await loadGuidance()
  const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
  const delivered = [
    INSTRUCTIONS, renderCoreAuthoringGuideXml(), ...Object.values(COMPONENT_MICRO_CARDS),
    guide.text, ...Object.values(guide.componentReferences),
  ].map(normalize)
  const leaks = sources.filter(({ source, question, answers }) =>
    [source, question, answers.join(" ")].map(normalize).some(prompt => delivered.some(text => text.includes(prompt))))
  expect(leaks.map(task => task.id)).toEqual([])
})
