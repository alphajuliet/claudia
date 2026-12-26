import { createRoute } from "@hono/zod-openapi";
import { StalenessQuerySchema, StalenessSchema } from "@claudia/shared";
import { staleness } from "../domain/staleness";
import { commonErrors, jsonResponse, newRouter } from "../lib/router";

export const stalenessRoutes = newRouter().openapi(
  createRoute({
    method: "get",
    path: "/api/staleness",
    tags: ["Views"],
    summary: "How long tasks have sat unchanged",
    description: "Open, unsnoozed next, wip and waitingOn tasks, counted by the days since each was last changed. Each count comes with its search query.",
    request: { query: StalenessQuerySchema },
    responses: { 200: jsonResponse(StalenessSchema, "Counts by status and age"), ...commonErrors },
  }),
  async (c) => c.json(await staleness(c.var.db, c.req.valid("query").context), 200),
);
