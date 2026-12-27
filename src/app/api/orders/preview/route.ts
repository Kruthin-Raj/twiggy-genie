import { runForUser } from "../../../../lib/commerce";
import { route } from "../../../../lib/http";

export const POST = route((req) => runForUser(req, "preview_order"));
