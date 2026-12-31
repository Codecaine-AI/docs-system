import { listenerCounts } from "../../../../docs-viewer/src/effect-ui/testing/probes";
import { installGrainCodeMask } from "../_lib/grain-code-mask";

let stop: (() => void) | undefined;
const api = {
  mount: (markup: string) => {
    stop?.();
    document.getElementById("root")!.innerHTML = markup + '<div class="docs-grain-layer"></div>';
    stop = installGrainCodeMask();
  },
  unmount: () => stop?.(),
  listenerCounts,
  // Read the CSSOM values the browser accepted, skipping the full-viewport layer.
  holes: async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const style = document.querySelector<HTMLElement>(".docs-grain-layer")!.style;
    const pairs = (value: string) => value.split(", ").slice(1).map((pair) => pair.split(" ").map(parseFloat));
    const sizes = pairs(style.maskSize);
    return pairs(style.maskPosition).map((position, i) => [...position, ...sizes[i]!]);
  },
};
(globalThis as unknown as { __t: typeof api }).__t = api;
