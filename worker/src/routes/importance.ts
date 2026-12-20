import { createRoute } from "@hono/zod-openapi";
import { ImportanceQuerySchema, ImportanceSchema } from "@claudia/shared";
import { importantTasks, jevScorer } from "../domain/importance";
import { commonErrors, jsonResponse, newRouter } from "../lib/router";

export const importanceRoutes = newRouter().openapi(
  createRoute({
    method: "get",
    path: "/api/important",
    tags: ["Views"],
    summary: "The tasks that matter most now",
    description:
      "Open tasks that are due or started, next or in progress, in the context, best first. With the JEVMODEL_API_KEY secret set, each task " +
      "(its title, notes, list, priority, dates and labels) is sent to the Jev decision model, which gives the probability that it " +
      "matters now (a noul answer); a score is kept until the task or the day changes. Otherwise, or when a call fails, a fixed rule " +
      "(priority, due date, status) scores it. `source` says which, and `jev` whether the model could be used.",
    request: { query: ImportanceQuerySchema },
    responses: { 200: jsonResponse(ImportanceSchema, "Tasks, most important first"), ...commonErrors },
  }),
  async (c) => {
    const key = c.env.JEVMODEL_API_KEY;
    return c.json(await importantTasks(c.var.db, c.req.valid("query"), key ? jevScorer(key) : null), 200);
  },
);
