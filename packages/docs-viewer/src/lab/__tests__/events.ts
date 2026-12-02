// DOM events for the lab's happy-dom tests: what fireEvent did for the React tests.

/** Types `value` into an input or textarea, as a user's edit does. */
export const typeInto = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
	field.value = value;
	field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
};

/** Presses one key on an element. Returns false when a handler cancelled the default. */
export const pressKey = (element: Element, key: string) =>
	element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

/** Moves the pointer onto or off an element. */
export const hover = (element: Element, type: "pointerenter" | "pointerleave") =>
	element.dispatchEvent(new PointerEvent(type, { bubbles: false, pointerType: "mouse" }));

/** The element `selector` names in `root`, for a test that expects it to exist. */
export const one = <E extends Element = HTMLElement>(root: ParentNode, selector: string): E => root.querySelector<E>(selector)!;
