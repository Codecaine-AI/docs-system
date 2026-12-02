import { afterEach, expect, test } from "bun:test";
import { ImageGridEditorNodeView } from "../components/rich-text/image-grid-editor-node-view";
import type { AtomNodeViewProps, DocAtomAttrs } from "../editor/views/atom-node-view";
import { mountComponent } from "../effect-ui/testing/mount";

let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
});

/** The node view over attrs that follow its writes, as the editor's transaction would. */
async function fixture({ editable = true }: { editable?: boolean } = {}) {
  let attrs: DocAtomAttrs = {
    blockId: "grid",
    blockText: null,
    blockProps: { images: [{ src: "a.png", heading: "Original", alt: "Original wall" }, { src: "b.png", heading: "Masked", alt: "Masked wall" }], columns: 2 },
  };
  const props = (): AtomNodeViewProps => ({ attrs, node: "docImageGrid", view: 0, editable, context: {} });
  const mounted = await mountComponent(ImageGridEditorNodeView, props());
  unmount = mounted.unmount;
  // Applies every write the view asked for, then waits for the render.
  const settle = async () => {
    await mounted.settle();
    for (const event of mounted.emitted.splice(0)) {
      if (event._tag === "RequestedAttrs") attrs = event.attrs;
    }
    await mounted.setProps(props());
  };
  const container = mounted.container;
  const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const field = (label: string, index = 0) =>
    [...container.querySelectorAll("label")].filter((element) => element.firstChild?.textContent === label)[index]!.querySelector<HTMLInputElement>("input")!;
  const type = async (input: HTMLInputElement | HTMLSelectElement, value: string, event = "input") => {
    input.value = value;
    input.dispatchEvent(new Event(event, { bubbles: true }));
    await settle();
  };
  const click = async (element: HTMLElement) => {
    element.click();
    await settle();
  };
  return { container, button, field, type, click };
}

test("grid controls retain labels while changing columns, order and image count", async () => {
  const ui = await fixture();
  await ui.type(ui.container.querySelector<HTMLSelectElement>('select[aria-label="Grid columns"]')!, "3", "change");
  expect(ui.container.querySelector(".docs-image-grid")?.getAttribute("style")).toContain("3");
  await ui.click(ui.button("Move image 2 earlier"));
  expect(ui.container.querySelector("img")?.getAttribute("src")).toBe("b.png");
  await ui.type(ui.field("Heading"), "Cropped and Masked");
  expect(ui.container.querySelector(".docs-image-grid-heading")?.textContent).toBe("Cropped and Masked");
  // An empty image path is never written.
  await ui.type(ui.field("Image path"), " ");
  expect(ui.container.querySelector("img")?.getAttribute("src")).toBe("b.png");
  await ui.type(ui.field("New image path"), "c.png");
  await ui.click([...ui.container.querySelectorAll("button")].find((element) => element.textContent === "Add image")!);
  expect(ui.container.querySelectorAll("img").length).toBe(3);
  expect(ui.field("New image path").value).toBe("");
  await ui.click(ui.button("Remove image 3"));
  expect(ui.container.querySelectorAll("img").length).toBe(2);
});

test("read-only editor preview hides all authoring controls", async () => {
  const ui = await fixture({ editable: false });
  expect(ui.container.querySelectorAll("img").length).toBe(2);
  expect(ui.container.querySelector("details")).toBeNull();
});
