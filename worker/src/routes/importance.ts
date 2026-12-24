import { createRoute } from "@hono/zod-openapi";
import { ImportanceQuerySchema, ImportanceSchema } from "@claudia/shared";
import { importantTasks } from "../domain/importance";
import { commonErrors, jsonResponse, newRouter } from "../lib/router";

export const importanceRoutes = newRouter().openapi(
  createRoute({
    method: "get",
    path: "/api/important",
    tags: ["Views"],
    summary: "The tasks that matter most now",
    description:
      "Open tasks that are due or started, next or in progress, in the context, best first. A fixed rule scores each from its priority, " +
      "due date and status labels; a tie goes to the earliest due date, then the oldest task.",
    request: { query: ImportanceQuerySchema },
    responses: { 200: jsonResponse(ImportanceSchema, "Tasks, most important first"), ...commonErrors },
  }),
  async (c) => c.json(await importantTasks(c.var.db, c.req.valid("query")), 200),
);
