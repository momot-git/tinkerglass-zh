// Adapter for upstream mods/background. It only reads mod.json and web files.
import { createModAdapter } from "../../scripts/lib/mod-adapter.mjs";

export default createModAdapter({ id: "background" });
