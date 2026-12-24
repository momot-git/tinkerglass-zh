// Adapter for upstream mods/aircraft_list. It only reads mod.json and web files.
import { createModAdapter } from "../../scripts/lib/mod-adapter.mjs";

export default createModAdapter({ id: "aircraft_list" });
