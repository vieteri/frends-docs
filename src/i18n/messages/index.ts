import { common } from "./common";
import { generate } from "./generate";
import { documents } from "./documents";
import { ask } from "./ask";
import { apis } from "./apis";
import { evaluate } from "./evaluate";
import { usage } from "./usage";
import { auth } from "./auth";
import { home } from "./home";
import { graph } from "./graph";
import { graphMap } from "./graphMap";
import { processImport } from "./processImport";
import { spaces } from "./spaces";
import { serverErrors } from "./serverErrors";

export const messages = { common, generate, documents, ask, apis, evaluate, usage, auth, home, graph, graphMap, processImport, spaces, serverErrors };
export type Namespace = keyof typeof messages;
