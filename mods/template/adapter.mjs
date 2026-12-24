// Adapter for upstream mods/template. It only reads mod.json and web files.
import { createModAdapter } from "../../scripts/lib/mod-adapter.mjs";

export default createModAdapter({ id: "template" });
