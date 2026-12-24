import { createRoute } from "@hono/zod-openapi";
import { ImportanceQuerySchema, ImportanceSchema } from "@claudia/shared";
import { importantTasks } from "../domain/importance";
import { commonErrors, jsonResponse, newRouter } from "../lib/router";

export const importanceRoutes = newRouter().openapi(
  createRoute({
    method: "get",
    path: "/api/important",
    tags: ["Views"],
    summary: "The tasks to do now",
    description:
      "Open, started tasks that are due, next or in progress, best first, each with why. In work hours (the `dashboard` setting) " +
      "work tasks come first, with two places in five for other tasks labelled as possible then; outside them, and while away, " +
      "work tasks are left out and `hiddenWorkDue` counts those due. A `context` other than all isn't filtered this way.",
    request: { query: ImportanceQuerySchema },
    responses: { 200: jsonResponse(ImportanceSchema, "Tasks, most important first"), ...commonErrors },
  }),
  async (c) => c.json(await importantTasks(c.var.db, c.req.valid("query")), 200),
);
