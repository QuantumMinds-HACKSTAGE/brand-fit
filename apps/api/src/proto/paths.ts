import { fileURLToPath } from "node:url";

/** Snapshot-ul local al datelor de pe computebox (scripts/snapshot.sh) și tot ce produce prototipul. */
export const DATA_DIR = process.env.PROTO_DATA ?? fileURLToPath(new URL("../../.data", import.meta.url));
