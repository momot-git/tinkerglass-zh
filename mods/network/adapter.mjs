// Adapter for upstream mods/network. It only reads mod.json and web files.
import { createModAdapter } from "../../scripts/lib/mod-adapter.mjs";

export default createModAdapter({ id: "network" });
