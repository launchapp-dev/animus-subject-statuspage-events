import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-statuspage-events";
const VERSION = "0.1.0";
const SUBJECT_KIND = "statuspage.event";
const DEFAULT_INCLUDE = "all";

type IncludeMode = "all" | "incidents" | "unresolved" | "scheduled" | "upcoming" | "active";
type StatuspageEventType = "incident" | "maintenance";

interface Config {
  baseUrl: string;
  include: IncludeMode;
  query?: string;
  limit: number;
}

interface StatuspagePage {
  id?: string;
  name?: string;
  url?: string;
  updated_at?: string;
}

interface StatuspageComponent {
  id?: string;
  name?: string;
  status?: string;
}

interface StatuspageUpdate {
  id?: string;
  body?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
  display_at?: string;
  incident_id?: string;
}

interface StatuspageEvent {
  id?: string;
  name?: string;
  status?: string;
  impact?: string;
  created_at?: string;
  updated_at?: string;
  monitoring_at?: string | null;
  resolved_at?: string | null;
  scheduled_for?: string | null;
  scheduled_until?: string | null;
  shortlink?: string | null;
  page_id?: string;
  components?: StatuspageComponent[];
  incident_updates?: StatuspageUpdate[];
}

interface StatuspageResponse {
  page?: StatuspagePage;
  incidents?: StatuspageEvent[];
  scheduled_maintenances?: StatuspageEvent[];
}

interface TypedEvent {
  type: StatuspageEventType;
  event: StatuspageEvent;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined): string {
  if (!raw) throw new Error("STATUSPAGE_BASE_URL is required");
  return raw.replace(/\/+$/, "");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readIncludeMode(raw: string | undefined): IncludeMode {
  const value = (raw ?? DEFAULT_INCLUDE).toLowerCase();
  if (["all", "incidents", "unresolved", "scheduled", "upcoming", "active"].includes(value)) return value as IncludeMode;
  throw new Error(`STATUSPAGE_INCLUDE must be one of all, incidents, unresolved, scheduled, upcoming, active; got ${raw}`);
}

function readConfig(): Config {
  return {
    baseUrl: normalizeBaseUrl(optionalEnv("STATUSPAGE_BASE_URL")),
    include: readIncludeMode(optionalEnv("STATUSPAGE_INCLUDE")),
    query: optionalEnv("STATUSPAGE_QUERY"),
    limit: readPositiveInt(optionalEnv("STATUSPAGE_LIMIT"), 50, 100),
  };
}

function encodePart(value: string): string {
  return encodeURIComponent(value);
}

function decodePart(value: string): string {
  return decodeURIComponent(value);
}

function apiPathForInclude(include: IncludeMode): string[] {
  switch (include) {
    case "all":
      return ["/api/v2/incidents.json", "/api/v2/scheduled-maintenances.json"];
    case "incidents":
      return ["/api/v2/incidents.json"];
    case "unresolved":
      return ["/api/v2/incidents/unresolved.json"];
    case "scheduled":
      return ["/api/v2/scheduled-maintenances.json"];
    case "upcoming":
      return ["/api/v2/scheduled-maintenances/upcoming.json"];
    case "active":
      return ["/api/v2/scheduled-maintenances/active.json"];
  }
}

function eventTypeForPath(path: string): StatuspageEventType {
  return path.includes("scheduled-maintenances") ? "maintenance" : "incident";
}

function eventSubjectId(baseUrl: string, type: StatuspageEventType, eventId: string): string {
  return `${SUBJECT_KIND}:${encodePart(baseUrl)}:${type}:${encodePart(eventId)}`;
}

function parseEventId(id: string): { baseUrl: string; type: StatuspageEventType; eventId: string } {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const [baseUrl, type, eventId, ...extra] = raw.split(":");
  if (!baseUrl || !eventId || extra.length > 0 || (type !== "incident" && type !== "maintenance")) {
    throw new Error(`expected id '${SUBJECT_KIND}:<base-url>:<incident|maintenance>:<event-id>', got '${id}'`);
  }
  return { baseUrl: decodePart(baseUrl), type, eventId: decodePart(eventId) };
}

function eventId(event: StatuspageEvent): string {
  return event.id ?? "unknown";
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function latestUpdate(event: StatuspageEvent): StatuspageUpdate | undefined {
  const updates = event.incident_updates ?? [];
  return updates[0];
}

function nativeStatus(event: StatuspageEvent): string {
  return event.status ?? "unknown";
}

function statusFromEvent(type: StatuspageEventType, event: StatuspageEvent): SubjectStatus {
  const status = nativeStatus(event);
  if (type === "maintenance") {
    if (status === "scheduled") return "ready";
    if (status === "in_progress" || status === "verifying") return "in-progress";
    if (status === "completed") return "done";
    return "ready";
  }
  if (status === "investigating" || status === "identified" || status === "monitoring") return "in-progress";
  if (status === "resolved" || status === "postmortem") return "done";
  return "blocked";
}

function priorityFromEvent(event: StatuspageEvent): number {
  switch ((event.impact ?? "none").toLowerCase()) {
    case "critical":
      return 0;
    case "major":
      return 1;
    case "minor":
      return 2;
    default:
      return 4;
  }
}

function labelsFromEvent(page: StatuspagePage | undefined, type: StatuspageEventType, event: StatuspageEvent): string[] {
  const labels = new Set<string>([type, nativeStatus(event), `impact:${event.impact ?? "none"}`]);
  if (page?.id) labels.add(`page:${page.id}`);
  if (page?.name) labels.add(page.name);
  for (const component of event.components ?? []) {
    if (component.name) labels.add(`component:${component.name}`);
    if (component.status) labels.add(`component-status:${component.status}`);
  }
  return [...labels];
}

function webUrl(config: Config, event: StatuspageEvent): string {
  return event.shortlink ?? `${config.baseUrl}/incidents/${eventId(event)}`;
}

function subjectFromEvent(config: Config, page: StatuspagePage | undefined, type: StatuspageEventType, event: StatuspageEvent, fetchedAt = new Date().toISOString()): Subject {
  const id = eventId(event);
  const createdAt = toIso(event.created_at) ?? fetchedAt;
  const updatedAt = toIso(event.updated_at) ?? createdAt;
  const latest = latestUpdate(event);
  return {
    id: eventSubjectId(config.baseUrl, type, id),
    kind: SUBJECT_KIND,
    title: event.name ?? `Statuspage ${type} ${id}`,
    description: latest?.body ?? `Statuspage ${type} on ${page?.name ?? config.baseUrl}`,
    status: statusFromEvent(type, event),
    created_at: createdAt,
    updated_at: updatedAt,
    labels: labelsFromEvent(page, type, event),
    assignee: undefined,
    url: webUrl(config, event),
    native_status: nativeStatus(event),
    priority: priorityFromEvent(event),
    custom: {
      type,
      page,
      event_id: id,
      impact: event.impact,
      status: event.status,
      monitoring_at: event.monitoring_at,
      resolved_at: event.resolved_at,
      scheduled_for: event.scheduled_for,
      scheduled_until: event.scheduled_until,
      latest_update: latest,
      components: event.components,
      api_url: `${config.baseUrl}/api/v2`,
      raw: event,
    },
  };
}

function matchesConfiguredFilters(config: Config, page: StatuspagePage | undefined, type: StatuspageEventType, event: StatuspageEvent): boolean {
  if (!config.query) return true;
  const needle = config.query.toLowerCase();
  const haystack = [
    config.baseUrl,
    page?.id,
    page?.name,
    type,
    event.id,
    event.name,
    event.status,
    event.impact,
    latestUpdate(event)?.body,
    ...(event.components ?? []).flatMap((component) => [component.name, component.status]),
  ].join(" ").toLowerCase();
  return haystack.includes(needle);
}

function matchesFilters(config: Config, page: StatuspagePage | undefined, type: StatuspageEventType, event: StatuspageEvent, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, page, type, event)) return false;
  const subject = subjectFromEvent(config, page, type, event);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

class StatuspageEventsClient {
  constructor(private readonly config: Config) {}

  async requestJson(path: string): Promise<StatuspageResponse> {
    const response = await fetch(`${this.config.baseUrl}${path}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Statuspage API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as StatuspageResponse;
  }

  async list(): Promise<{ page?: StatuspagePage; events: TypedEvent[] }> {
    let page: StatuspagePage | undefined;
    const events: TypedEvent[] = [];
    for (const path of apiPathForInclude(this.config.include)) {
      const payload = await this.requestJson(path);
      page ??= payload.page;
      const type = eventTypeForPath(path);
      const rows = type === "maintenance" ? payload.scheduled_maintenances ?? [] : payload.incidents ?? [];
      for (const event of rows) events.push({ type, event });
    }
    return { page, events: events.slice(0, this.config.limit) };
  }

  async get(type: StatuspageEventType, id: string): Promise<{ page?: StatuspagePage; type: StatuspageEventType; event: StatuspageEvent }> {
    const include: IncludeMode = type === "maintenance" ? "scheduled" : "incidents";
    const originalInclude = this.config.include;
    this.config.include = include;
    try {
      const { page, events } = await this.list();
      const found = events.find((row) => row.type === type && eventId(row.event) === id);
      if (!found) throw new Error(`Statuspage ${type} not found in fetched page: ${id}`);
      return { page, type: found.type, event: found.event };
    } finally {
      this.config.include = originalInclude;
    }
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: StatuspageEventsClient; config: Config } | null = null;
  const runtime = (): { client: StatuspageEventsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new StatuspageEventsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const { page, events } = await client.list();
      return {
        subjects: events.filter(({ type, event }) => matchesFilters(config, page, type, event, params)).map(({ type, event }) => subjectFromEvent(config, page, type, event)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      const id = parseEventId(params.id);
      if (id.baseUrl !== config.baseUrl) throw new Error(`Statuspage id was created for ${id.baseUrl}, but STATUSPAGE_BASE_URL is ${config.baseUrl}`);
      const { page, type, event } = await client.get(id.type, id.eventId);
      return subjectFromEvent(config, page, type, event);
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["investigating", "identified", "monitoring", "resolved", "postmortem", "scheduled", "in_progress", "verifying", "completed", "unknown"],
        status_dispatch_hints: [
          { native_status: "investigating", status: "in-progress" },
          { native_status: "identified", status: "in-progress" },
          { native_status: "monitoring", status: "in-progress" },
          { native_status: "resolved", status: "done" },
          { native_status: "postmortem", status: "done" },
          { native_status: "scheduled", status: "ready" },
          { native_status: "in_progress", status: "in-progress" },
          { native_status: "verifying", status: "in-progress" },
          { native_status: "completed", status: "done" },
        ],
        custom_fields: ["type", "page", "event_id", "impact", "status", "monitoring_at", "resolved_at", "scheduled_for", "scheduled_until", "latest_update", "components", "api_url", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  StatuspageEventsClient,
  apiPathForInclude,
  eventId,
  eventSubjectId,
  labelsFromEvent,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  parseEventId,
  priorityFromEvent,
  statusFromEvent,
  subjectFromEvent,
  toIso,
  webUrl,
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Atlassian Statuspage public events subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "STATUSPAGE_BASE_URL", description: "Public Statuspage base URL, for example https://www.githubstatus.com.", required: true },
    { name: "STATUSPAGE_INCLUDE", description: "Optional event set: all, incidents, unresolved, scheduled, upcoming, or active. Defaults to all.", required: false },
    { name: "STATUSPAGE_QUERY", description: "Optional local text query applied to status page events.", required: false },
    { name: "STATUSPAGE_LIMIT", description: "Optional maximum event count from 1 to 100. Defaults to 50.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
