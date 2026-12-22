// The console Worker's entry: OpenNext's worker behind the page cache.
// scripts/install-page-cache.mjs puts this in place of `.open-next/worker.js`
// and OpenNext's own beside it as app-worker.js.
import { withPageCache } from "./page-cache.mjs";

export default withPageCache(() => import("./app-worker.js"));
