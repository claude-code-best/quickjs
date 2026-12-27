import * as all from "./phosphor/src/ssr/index.ts";
import { renderToStaticMarkup } from "react-dom/server";
import type { IconWeight } from "./phosphor/src/lib/types.ts";

const weights: IconWeight[] = ["thin", "light", "regular", "bold", "fill", "duotone"];
// The public barrel exports deprecated aliases for many of the same components.
const { SSRBase, ...exports } = all;
const icons = [...new Set(Object.values(exports))];
if (icons.length !== 1512)
    throw new Error(`Unexpected number of unique icons: ${icons.length}`);
icons.sort((a, b) => a.displayName! < b.displayName! ? -1 : a.displayName! > b.displayName! ? 1 : 0);
for (const Icon of icons) {
    for (const weight of weights) {
        console.log(renderToStaticMarkup(<Icon weight={weight} alt={Icon.displayName} />));
    }
}
