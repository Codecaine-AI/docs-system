import { describe, expect, test } from "bun:test"
import { Story } from "@effect/ui/testing"
import {
  PanZoom,
  PanZoomInput as Input,
  fitContent,
  initialPanZoom,
  panZoomReadout,
  stepPanZoom,
  wheelZoomFactor,
  zoomAtPoint,
  type PanZoomInput,
  type PanZoomState,
} from "./usePanZoom"

const props = { contentWidth: 400, contentHeight: 200, enabled: true }

// The headless component's update is `stepPanZoom` over its props' content size: a story of it
// sends inputs and reads the Model.
const story = () => {
  let model: PanZoomState = initialPanZoom
  return {
    get model() { return model },
    send: (input: PanZoomInput) => { model = stepPanZoom(model, input, { width: props.contentWidth, height: props.contentHeight }) },
  }
}

describe("pan-zoom math", () => {
  test("zoomAtPoint keeps the content point under the cursor fixed", () => {
    const next = zoomAtPoint({ x: 10, y: 20, zoom: 1 }, { x: 110, y: 120 }, 2)
    expect(next).toEqual({ zoom: 2, x: -90, y: -80 })
    // The content point (100, 100) stays at viewport (110, 120).
    expect(next.x + 100 * next.zoom).toBe(110)
  })

  test("fitContent frames the content with padding, and falls back to 1 unmeasured", () => {
    expect(fitContent({ width: 848, height: 448 }, { width: 400, height: 200 })).toEqual({ zoom: 2, x: 24, y: 24 })
    expect(fitContent({ width: 0, height: 0 }, { width: 400, height: 200 }).zoom).toBe(1)
  })

  test("wheelZoomFactor normalizes line and page deltas and clamps a notch", () => {
    expect(wheelZoomFactor({ deltaY: 100, deltaMode: 0 }, 500)).toBeCloseTo(Math.exp(-0.3))
    expect(wheelZoomFactor({ deltaY: 1, deltaMode: 1 }, 500)).toBeCloseTo(Math.exp(-0.16))
    expect(wheelZoomFactor({ deltaY: -2, deltaMode: 0 }, 500)).toBeCloseTo(Math.exp(0.02))
  })
})

describe("PanZoom", () => {
  test("story: opening fits, the user's moves stop a resize from re-fitting, and Fit resets", () => {
      const s = story()
      s.send(Input.Measured({ width: 848, height: 448, refit: "always" }))
      expect(panZoomReadout(s.model)).toMatchObject({ zoomPercent: 100, transform: "translate(24px, 24px) scale(2)" })
      s.send(Input.ClickedZoomIn())
      expect(panZoomReadout(s.model).zoomPercent).toBe(125)
      s.send(Input.Measured({ width: 1000, height: 600, refit: "unlessMoved" }))
      expect(panZoomReadout(s.model).zoomPercent).toBe(125)
      expect(s.model.viewport).toEqual({ width: 1000, height: 600 })
      s.send(Input.ClickedFit())
      expect(s.model.moved).toBe(false)
      expect(panZoomReadout(s.model).zoomPercent).toBe(100)
      s.send(Input.Measured({ width: 848, height: 448, refit: "unlessMoved" }))
      expect(s.model.zoom).toBe(2)
    })

  test("story: zoom clamps between half the fit and 8x, with the buttons disabled at the ends", () => {
      const s = story()
      s.send(Input.Measured({ width: 848, height: 448, refit: "always" }))
      for (let i = 0; i < 10; i++) s.send(Input.ClickedZoomOut())
      expect(s.model.zoom).toBeCloseTo(1)
      expect(panZoomReadout(s.model)).toMatchObject({ zoomPercent: 50, canZoomOut: false, canZoomIn: true })
      for (let i = 0; i < 20; i++) s.send(Input.Wheeled({ factor: 2, x: 0, y: 0 }))
      expect(s.model.zoom).toBe(8)
      expect(panZoomReadout(s.model).canZoomIn).toBe(false)
    })

  test("story: drags and keys pan, Shift pans four times as far, 0 fits", () => {
      const s = story()
      s.send(Input.Measured({ width: 848, height: 448, refit: "always" }))
      s.send(Input.StartedPan())
      expect(panZoomReadout(s.model).isPanning).toBe(true)
      s.send(Input.Dragged({ dx: 5, dy: -3 }))
      s.send(Input.EndedPan())
      expect([s.model.x, s.model.y, s.model.panning]).toEqual([29, 21, false])
      s.send(Input.PressedKey({ key: "ArrowLeft", shift: false }))
      expect(s.model.x).toBe(77)
      s.send(Input.PressedKey({ key: "ArrowUp", shift: true }))
      expect(s.model.y).toBe(21 + 192)
      s.send(Input.PressedKey({ key: "=", shift: false }))
      expect(panZoomReadout(s.model).zoomPercent).toBe(125)
      s.send(Input.PressedKey({ key: "0", shift: false }))
      expect([s.model.x, s.model.y, s.model.zoom]).toEqual([24, 24, 2])
      s.send(Input.StartedPan())
      s.send(Input.Disabled())
      expect(s.model.panning).toBe(false)
    })

  test("parts: the readout, the button states and the viewport attributes come from the Model", () => {
    const s = story()
    s.send(Input.Measured({ width: 848, height: 448, refit: "always" }))
    s.send(Input.StartedPan())
    const panZoom = Story.parts(PanZoom, { model: s.model, props })
    expect([panZoom.zoomPercent, panZoom.canZoomIn, panZoom.canZoomOut, panZoom.isPanning]).toEqual([100, true, true, true])
    expect(panZoom.transform).toBe("translate(24px, 24px) scale(2)")
  })
})
