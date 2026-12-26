import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { parseGroup, parseSort, SEARCH_GROUPS, SEARCH_SORTS } from "./search";

extendZodWithOpenApi(z);

// Single source of truth for the API: the Worker derives the OpenAPI spec from
// these, and the web client and MCP tools reuse them.

export const CONTEXTS = ["work", "personal", "home"] as const;
export const TASK_KINDS = ["task", "heading"] as const;
export const RECUR_FROM = ["due", "completion"] as const;
export const PRIORITIES = ["low", "normal", "high"] as const;
/** A label's colour, a name from the palette; null is the default grey. The shades for light and dark are in the web app's CSS. */
export const LABEL_COLOURS = [
  "red", "orange", "amber", "yellow", "lime", "green", "teal", "cyan",
  "sky", "blue", "indigo", "violet", "purple", "pink", "rose", "brown",
] as const;
export const ACTORS = ["web", "mcp", "shortcut", "cli", "import", "email", "system"] as const;
export const SCOPES = ["read", "write", "admin"] as const;

export const HealthSchema = z.object({
  ok: z.literal(true),
  service: z.literal("claudia"),
});
export type Health = z.infer<typeof HealthSchema>;

export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: "not_found" }),
      message: z.string(),
      issues: z.array(z.unknown()).optional(),
    }),
  })
  .openapi("Error");

export const IdSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "Expected a ULID");
export const IdParam = z.object({ id: IdSchema });

const Timestamp = z.string().datetime();
const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");

// Where to place an item among its siblings. Omit both to append.
export const placementShape = { afterId: IdSchema.optional(), beforeId: IdSchema.optional() };
const notBoth = (p: { afterId?: string | undefined; beforeId?: string | undefined }) => !(p.afterId && p.beforeId);
const NOT_BOTH = "Give afterId or beforeId, not both";
export const PlacementSchema = z.object(placementShape).refine(notBoth, NOT_BOTH);

// Folders
export const FolderSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    parentId: IdSchema.nullable(),
    context: z.enum(CONTEXTS),
    position: z.string(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .openapi("Folder");
export const FolderCreateSchema = z
  .object({
    name: z.string().min(1),
    context: z.enum(CONTEXTS).optional().openapi({ description: "Needed for a top-level folder; a subfolder takes its parent's" }),
    parentId: IdSchema.nullable().optional(),
  })
  .openapi("FolderCreate");
export const FolderUpdateSchema = z
  .object({
    name: z.string().min(1).optional(),
    context: z.enum(CONTEXTS).optional().openapi({ description: "Applies to the folders under it too" }),
  })
  .openapi("FolderUpdate");
export const FolderMoveSchema = z
  .object({ parentId: IdSchema.nullable().optional(), ...placementShape })
  .refine(notBoth, NOT_BOTH)
  .openapi("FolderMove");

// Lists
export const ListSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    folderId: IdSchema.nullable(),
    position: z.string(),
    archivedAt: Timestamp.nullable(),
    inbox: z.boolean().openapi({ description: "The Inbox: where capture puts tasks, whatever the list is called. One list at most." }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .openapi("List");
const makeInbox = z.literal(true).optional().openapi({ description: "Make this list the Inbox, in place of the current one" });
export const ListCreateSchema = z
  .object({ name: z.string().min(1), folderId: IdSchema.nullable().optional(), inbox: makeInbox })
  .openapi("ListCreate");
export const ListUpdateSchema = z
  .object({
    name: z.string().min(1).optional(),
    archived: z.boolean().optional().openapi({ description: "Archive or unarchive the list (not the Inbox)" }),
    inbox: makeInbox,
  })
  .openapi("ListUpdate");
export const ListMoveSchema = z
  .object({ folderId: IdSchema.nullable().optional(), ...placementShape })
  .refine(notBoth, NOT_BOTH)
  .openapi("ListMove");

// Tokens
export const TokenSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    scopes: z.array(z.enum(SCOPES)),
    lastUsedAt: Timestamp.nullable(),
    expiresAt: Timestamp.nullable(),
    revokedAt: Timestamp.nullable(),
    createdAt: Timestamp,
  })
  .openapi("Token");
export const TokenCreateSchema = z
  .object({
    name: z.string().min(1),
    scopes: z.array(z.enum(SCOPES)).min(1),
    expiresAt: Timestamp.nullable().optional(),
  })
  .openapi("TokenCreate");
export const TokenCreatedSchema = TokenSchema.extend({
  token: z.string().openapi({ description: "The secret. Shown once; only its hash is stored." }),
}).openapi("TokenCreated");

export const MeSchema = z
  .object({
    name: z.string(),
    scopes: z.array(z.enum(SCOPES)),
    expiresAt: Timestamp.nullable(),
  })
  .openapi("Me");

// Open-task counts for the sidebar, per list, so a client can add up whichever lists it shows.
export const ListCountsSchema = z
  .object({
    open: z.number().int().openapi({ description: "Open, unsnoozed tasks (not headings), subtasks included" }),
    today: z.number().int().openapi({ description: "Of those, started or due today or earlier (a start date, a due date, or a due time by its day in the user's time zone)" }),
    labels: z.record(z.string(), z.number().int()).openapi({ description: "Of those, how many carry each label, keyed by lower-case label name" }),
  })
  .openapi("ListCounts");
export const CountsSchema = z
  .object({ lists: z.record(z.string(), ListCountsSchema).openapi({ description: "Keyed by list ID; lists with no open tasks are left out" }) })
  .openapi("Counts");
export type Counts = z.infer<typeof CountsSchema>;

export type Folder = z.infer<typeof FolderSchema>;
export type List = z.infer<typeof ListSchema>;
export type Token = z.infer<typeof TokenSchema>;
export type Me = z.infer<typeof MeSchema>;

// Labels
export const LabelNameSchema = z.string().trim().min(1).max(64);
export const LabelColourSchema = z.enum(LABEL_COLOURS).nullable().openapi({ description: "A palette colour, or null for the default grey" });
export const LabelSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    color: LabelColourSchema,
    status: z.boolean().openapi({ description: "A status label (next, wip, waitingOn, ...): a task has one at most" }),
    statusPosition: z.string().nullable().openapi({ description: "Its place among the status labels (sort by it); null when not one" }),
    createdAt: Timestamp,
  })
  .openapi("Label");
const makeStatus = z.boolean().optional().openapi({ description: "Make it a status label (last among them) or an ordinary one" });
export const LabelCreateSchema = z.object({ name: LabelNameSchema, color: LabelColourSchema.optional(), status: makeStatus }).openapi("LabelCreate");
export const LabelUpdateSchema = z
  .object({ name: LabelNameSchema.optional(), color: LabelColourSchema.optional(), status: makeStatus })
  .refine((b) => b.name !== undefined || b.color !== undefined || b.status !== undefined, "Send a name, color or status")
  .openapi("LabelUpdate");
export const LabelMoveSchema = PlacementSchema.openapi("LabelMove");

// Tasks. `kind: "heading"` rows are section headings within a list.
export const TaskSchema = z
  .object({
    id: IdSchema,
    listId: IdSchema,
    parentId: IdSchema.nullable(),
    kind: z.enum(TASK_KINDS),
    position: z.string(),
    title: z.string(),
    notes: z.string().nullable(),
    dueDate: DateOnly.nullable(),
    dueAt: Timestamp.nullable(),
    startDate: DateOnly.nullable(),
    snoozedUntil: Timestamp.nullable(),
    recurRule: z.string().nullable().openapi({ example: "FREQ=WEEKLY;BYDAY=MO" }),
    recurFrom: z.enum(RECUR_FROM).nullable(),
    priority: z.enum(PRIORITIES),
    completedAt: Timestamp.nullable(),
    labels: z.array(z.string()).openapi({ description: "Label names" }),
    metadata: z.record(z.unknown()).nullable(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .openapi("Task");

export const TaskCompletionSchema = TaskSchema.extend({
  subtasks: z.number().int().openapi({ description: "Open subtasks completed (or reopened) with it" }),
}).openapi("TaskCompletion");

export const TaskCopySchema = TaskSchema.extend({
  subtasks: z.number().int().openapi({ description: "Open subtasks copied with it, at every level" }),
}).openapi("TaskCopy");

/** Most lines one paste of subtasks takes. */
export const MAX_SUBTASK_LINES = 200;

export const SubtasksCreateSchema = z
  .object({
    text: z.string().min(1).max(50_000).openapi({
      description: `One subtask per line (at most ${MAX_SUBTASK_LINES}); blank lines are skipped, list markers (-, *, 1.) and checkboxes ([ ]) dropped, and #labels read as quick add does`,
      example: "- Passport #travel\n- Tickets",
    }),
  })
  .openapi("SubtasksCreate");

export const SubtasksCreatedSchema = z.object({ tasks: z.array(TaskSchema) }).openapi("SubtasksCreated");

export const taskFieldShapes = {
  title: z.string().min(1),
  notes: z.string().nullable(),
  dueDate: DateOnly.nullable(),
  dueAt: Timestamp.nullable(),
  startDate: DateOnly.nullable().openapi({
    description: "The day work can begin. One still to come gives a task with no status the status deferred; when the day comes (or the date is cleared), deferred becomes next",
  }),
  snoozedUntil: Timestamp.nullable().openapi({ description: "Hidden from views until then. The app no longer sets it: snoozing sets startDate" }),
  recurRule: z.string().min(1).nullable(),
  recurFrom: z.enum(RECUR_FROM).nullable(),
  priority: z.enum(PRIORITIES).openapi({ description: "Normal unless set" }),
  labels: z.array(LabelNameSchema).openapi({
    description: "Replaces the task's labels; missing ones are created. A task has one status label (next, wip, waitingOn, ...) at most: given more, the one it didn't have already (the last of those) wins",
  }),
  metadata: z.record(z.unknown()).nullable(),
};

export const taskCreateShape = {
  listId: IdSchema,
  parentId: IdSchema.nullable().optional(),
  kind: z.enum(TASK_KINDS).optional(),
  title: taskFieldShapes.title,
  notes: taskFieldShapes.notes.optional(),
  dueDate: taskFieldShapes.dueDate.optional(),
  dueAt: taskFieldShapes.dueAt.optional(),
  startDate: taskFieldShapes.startDate.optional(),
  snoozedUntil: taskFieldShapes.snoozedUntil.optional(),
  recurRule: taskFieldShapes.recurRule.optional(),
  recurFrom: taskFieldShapes.recurFrom.optional(),
  priority: taskFieldShapes.priority.optional(),
  labels: taskFieldShapes.labels.optional(),
  metadata: taskFieldShapes.metadata.optional(),
};

export const TaskCreateSchema = z
  .object({
    ...taskCreateShape,
    ...placementShape,
    atStart: z
      .boolean()
      .optional()
      .openapi({ description: "Put the task first among its siblings rather than last (ignored with afterId or beforeId)" }),
  })
  .refine(notBoth, NOT_BOTH)
  .openapi("TaskCreate");

export const TaskUpdateSchema = z.object(taskFieldShapes).partial().openapi("TaskUpdate");

export const TaskMoveSchema = z
  .object({
    listId: IdSchema.optional(),
    parentId: IdSchema.nullable().optional(),
    ...placementShape,
    atStart: z
      .boolean()
      .optional()
      .openapi({ description: "Put the task first among its new siblings rather than last (ignored with afterId or beforeId)" }),
    withSection: z
      .boolean()
      .optional()
      .openapi({ description: "For a heading: move the tasks under it (down to the next heading) with it" }),
  })
  .refine(notBoth, NOT_BOTH)
  .openapi("TaskMove");

// Views: the built-in smart lists. What each shows is decided by the server (worker/src/domain/views.ts).
/**
 * The built-in views. Each is a search-language query (with the search defaults: open, unsnoozed, no headings, the
 * context's lists), so a view and the same typed search can't disagree.
 */
export const VIEWS = [
  { id: "inbox", name: "Inbox", label: null, query: "is:inbox" },
  { id: "today", name: "Today", label: null, query: "due:<=today OR start:<=today" },
  { id: "next", name: "Next", label: "next", query: "#next" },
  { id: "wip", name: "WIP", label: "wip", query: "#wip" },
  { id: "waiting", name: "Waiting", label: "waitingOn", query: "#waitingOn" },
  { id: "someday", name: "Someday", label: "someday", query: "#someday" },
] as const;
export const VIEW_IDS = ["inbox", "today", "next", "wip", "waiting", "someday"] as const satisfies readonly (typeof VIEWS)[number]["id"][];
export type ViewId = (typeof VIEW_IDS)[number];
export const ViewIdParam = z.object({
  id: z.enum(VIEW_IDS).openapi({ param: { name: "id", in: "path" }, example: "today" }),
});
/** "all", or one context: lists not in a folder show in every context, and the Inbox always does. */
export const ContextFilterSchema = z.enum(["all", ...CONTEXTS]).default("all").openapi({ description: "Narrow to the lists of one context" });
export type ContextFilter = z.infer<typeof ContextFilterSchema>;
export const ViewSummarySchema = z
  .object({
    id: z.enum(VIEW_IDS),
    name: z.string(),
    label: z.string().nullable().openapi({ description: "The label the view shows (and quick add in it gives), if any" }),
    query: z.string().openapi({ description: "What it shows, as a search query (GET /api/search?q=...)", example: "#next" }),
    count: z.number().int().openapi({ description: "Open tasks it shows now" }),
  })
  .openapi("ViewSummary");
export const ViewTasksQuerySchema = z.object({
  context: ContextFilterSchema,
  status: z.enum(["open", "completed"]).default("open").openapi({
    description: "open: what the view shows. completed: what it showed and was completed (for Today, completed today)",
  }),
  limit: z.coerce.number().int().min(1).max(500).default(500),
  offset: z.coerce.number().int().min(0).default(0),
});

export const TaskQuerySchema = z.object({
  listId: IdSchema.optional(),
  parentId: IdSchema.optional(),
  status: z.enum(["open", "completed", "all"]).default("open"),
  label: z.string().optional().openapi({ description: "Only tasks with this label (name, case-insensitive)" }),
  priority: z.enum(PRIORITIES).optional().openapi({ description: "Only tasks with this priority" }),
  dueBefore: DateOnly.optional().openapi({ description: "Due date, or due time in the user's time zone, on or before this date" }),
  dueAfter: DateOnly.optional().openapi({ description: "Due date, or due time in the user's time zone, on or after this date" }),
  activeBy: DateOnly.optional().openapi({ description: "Due, as for dueBefore, or with a start date, on or before this date. This is the Today view" }),
  q: z.string().optional().openapi({ description: "Case-insensitive match on title or notes" }),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

// Search: the query language is described in docs/plans/2026-11-16-search-language-design.md.
const SortParam = z.string().refine((s) => parseSort(s) !== null, "sort is a key (list, priority, due, start, created, updated, title), optionally with -desc");
const GroupParam = z.string().refine((s) => parseGroup(s) !== null, "group is list, due, priority, label, status, none, or label:a,b");
export const SearchQuerySchema = z.object({
  q: z.string().default("").openapi({
    description:
      "The search: words match title or notes; fields such as #next, label:, list:, folder:, context:, priority:, due:<=today, start:, is:available, is:inbox, has:due; AND, OR, NOT, -term and parentheses. sort: and group: at the top level set the sort and grouping",
    example: "folder:Work (#wip OR due:<=today) sort:due",
  }),
  context: ContextFilterSchema.openapi({ description: "Narrow to the lists of one context, unless the query names context: or folder:" }),
  status: z.enum(["open", "completed", "all"]).optional().openapi({
    description: "Overrides which tasks by completion. Without it: open ones, unless the query mentions is:completed, is:open or completed:",
  }),
  sort: SortParam.optional().openapi({ description: "Overrides sort: in the query, e.g. due-desc" }),
  group: GroupParam.optional().openapi({ description: "Overrides group: in the query, e.g. label:wip,next" }),
  limit: z.coerce.number().int().min(1).max(500).default(500),
  offset: z.coerce.number().int().min(0).default(0),
});
export const SearchSortSchema = z.object({ by: z.enum(SEARCH_SORTS), desc: z.boolean() }).openapi("SearchSort");
export const SearchGroupSchema = z.object({ by: z.enum(SEARCH_GROUPS), labels: z.array(z.string()).optional() }).openapi("SearchGroup");
export const SearchResultSchema = z
  .object({
    tasks: z.array(TaskSchema),
    sort: SearchSortSchema.openapi({ description: "The sort in effect" }),
    group: SearchGroupSchema.openapi({ description: "The grouping in effect (applied by the client: tasks come as one sorted list)" }),
  })
  .openapi("SearchResult");
export type SearchResult = z.infer<typeof SearchResultSchema>;

export type Task = z.infer<typeof TaskSchema>;
export type TaskCompletion = z.infer<typeof TaskCompletionSchema>;
export type Label = z.infer<typeof LabelSchema>;
export type LabelColour = (typeof LABEL_COLOURS)[number];

// Saved filters: the smart views. `query` is in the search language (as GET /api/search's `q`), without sort: or
// group:, which saving moves into `sort` and `group` (null for the default).
export const FilterDisplaySchema = z
  .object({ showCompleted: z.boolean().optional().openapi({ description: "Whether completed tasks show when the view opens" }) })
  .strict()
  .openapi("FilterDisplay");
export const FilterSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    query: z.string().openapi({ example: "folder:Work (#wip OR due:<=today)" }),
    sort: z.string().nullable().openapi({ description: "The sort, e.g. due-desc; null for the default", example: "due" }),
    group: z.string().nullable().openapi({ description: "The grouping, e.g. label:wip,next; null for the default", example: "label:event,wip,next" }),
    display: FilterDisplaySchema,
    folderId: IdSchema.nullable(),
    position: z.string(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .openapi("Filter");
const filterFields = {
  name: z.string().min(1),
  query: z.string().openapi({ description: "In the search language. A top-level sort: or group: moves into sort or group, unless they are given too" }),
  sort: SortParam.nullable().optional().openapi({ description: "The sort (as GET /api/search's sort); null for the default" }),
  group: GroupParam.nullable().optional().openapi({ description: "The grouping (as GET /api/search's group); null for the default" }),
  display: FilterDisplaySchema.optional(),
};
export const FilterCreateSchema = z
  .object({ ...filterFields, folderId: IdSchema.nullable().optional() })
  .openapi("FilterCreate");
export const FilterUpdateSchema = z.object(filterFields).partial().openapi("FilterUpdate");
export const FilterMoveSchema = z
  .object({ folderId: IdSchema.nullable().optional(), ...placementShape })
  .refine(notBoth, NOT_BOTH)
  .openapi("FilterMove");
export const FilterRunQuerySchema = z.object({
  context: SearchQuerySchema.shape.context,
  status: SearchQuerySchema.shape.status,
  limit: SearchQuerySchema.shape.limit,
  offset: SearchQuerySchema.shape.offset,
});

// Settings: single-user key/value JSON (e.g. `keymap`, `timeZone`).
export const SettingKeySchema = z.string().regex(/^[a-z][a-zA-Z0-9._-]{0,63}$/, "Letters, digits, . _ - ; start with a lowercase letter");
export const SettingKeyParam = z.object({ key: SettingKeySchema });
export const SettingValueSchema = z
  .object({ value: z.any() })
  .refine((o) => "value" in o, "value is required")
  .openapi("SettingValue");
export const SettingSchema = z
  .object({ key: z.string(), value: z.any(), updatedAt: Timestamp })
  .openapi("Setting");

export type Filter = z.infer<typeof FilterSchema>;
export type Setting = z.infer<typeof SettingSchema>;

// Backup: the whole database as SQL in R2 (made nightly; POST /api/backup makes one now).
export const BackupResultSchema = z
  .object({
    key: z.string().openapi({ example: "nightly/claudia-2026-11-08.sql" }),
    bytes: z.number().int(),
    rows: z.record(z.string(), z.number().int()).openapi({ description: "Rows written per table" }),
  })
  .openapi("BackupResult");

// Capture: one line of text into the Inbox, read as quick add reads it (for the iOS Shortcut and other quick clients).
export const CaptureSchema = z
  .object({
    text: z.string().trim().min(1).max(1000).openapi({ example: "Buy milk #errand tomorrow 5pm" }),
    notes: z.string().max(100_000).nullable().optional().openapi({ description: "Notes, such as a URL from the share sheet" }),
  })
  .openapi("Capture");

export const ImportanceQuerySchema = z.object({
  context: ContextFilterSchema,
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export const StalenessQuerySchema = z.object({ context: ContextFilterSchema });
export const ImportantTaskSchema = z
  .object({
    task: TaskSchema,
    importance: z.number().min(0).max(1).openapi({ description: "0 to 1: how much the task matters now, by the fixed rule" }),
    reasons: z.array(z.string()).openapi({ description: "Why it scores as it does", example: ["due today", "high priority"] }),
  })
  .openapi("ImportantTask");
export const DASHBOARD_MODES = ["work", "off", "away"] as const;
export type DashboardMode = (typeof DASHBOARD_MODES)[number];
export const ImportanceSchema = z
  .object({
    mode: z.enum(DASHBOARD_MODES).openapi({ description: "work: in work hours. off: outside them. away: up to the away-until date" }),
    hiddenWorkDue: z.number().int().openapi({ description: "Work tasks due today or overdue that the mode leaves out" }),
    tasks: z.array(ImportantTaskSchema),
  })
  .openapi("Importance");

export const STALENESS_STATUSES = ["next", "wip", "waitingOn"] as const;
export const AGES = ["fresh", "ageing", "stale"] as const;
export type Age = (typeof AGES)[number];
export const StalenessSchema = z
  .object({
    statuses: z.array(z.object({
      status: z.enum(STALENESS_STATUSES),
      ages: z.array(z.object({
        age: z.enum(AGES).openapi({ description: "Last changed: fresh, within 7 days; ageing, 7 to 27 days ago; stale, 28 days or more" }),
        count: z.number().int(),
        query: z.string().openapi({ description: "The search that lists these tasks" }),
      })),
    })),
  })
  .openapi("Staleness");
export type Staleness = z.infer<typeof StalenessSchema>;

/** The `dashboard` setting. A missing or malformed field takes its default, so a bad value can't break the Dashboard. */
export const DASHBOARD_SETTING = "dashboard";
const clock = z.string().regex(/^([01]\d|2[0-4]):[0-5]\d$/);
export const DashboardSettingsSchema = z.object({
  /** 1 Monday to 7 Sunday. */
  workDays: z.array(z.number().int().min(1).max(7)).catch([1, 2, 3, 4, 5]),
  workStart: clock.catch("08:00"),
  workEnd: clock.catch("18:00"),
  awayUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().catch(null),
  anytimeLabels: z.array(z.string()).catch(["call", "errand", "pay"]),
});
export type DashboardSettings = z.infer<typeof DashboardSettingsSchema>;
export const dashboardSettings = (value: unknown): DashboardSettings =>
  DashboardSettingsSchema.parse(value && typeof value === "object" ? value : {});
