import { describe, expect, it } from "vitest";
import {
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
} from "./index";

const config = {
  baseUrl: "https://www.githubstatus.com",
  include: "all" as const,
  limit: 50,
};

const page = {
  id: "kctbh9vrtdwd",
  name: "GitHub",
  url: "https://www.githubstatus.com",
  updated_at: "2026-05-29T12:00:00Z",
};

const incident = {
  id: "abc123",
  name: "Actions degraded performance",
  status: "monitoring",
  impact: "minor",
  created_at: "2026-05-29T10:00:00Z",
  updated_at: "2026-05-29T10:30:00Z",
  shortlink: "https://stspg.io/example",
  components: [{ id: "actions", name: "Actions", status: "degraded_performance" }],
  incident_updates: [{ id: "upd1", body: "We are monitoring recovery.", status: "monitoring", created_at: "2026-05-29T10:30:00Z" }],
};

const maintenance = {
  id: "maint1",
  name: "Scheduled database maintenance",
  status: "scheduled",
  impact: "none",
  created_at: "2026-05-28T10:00:00Z",
  updated_at: "2026-05-28T11:00:00Z",
  scheduled_for: "2026-05-30T10:00:00Z",
  scheduled_until: "2026-05-30T12:00:00Z",
};

describe("Statuspage event helpers", () => {
  it("builds paths and encoded ids", () => {
    expect(apiPathForInclude("all")).toEqual(["/api/v2/incidents.json", "/api/v2/scheduled-maintenances.json"]);
    expect(apiPathForInclude("unresolved")).toEqual(["/api/v2/incidents/unresolved.json"]);
    expect(apiPathForInclude("active")).toEqual(["/api/v2/scheduled-maintenances/active.json"]);
    const id = eventSubjectId(config.baseUrl, "incident", incident.id);
    expect(parseEventId(id)).toEqual({ baseUrl: config.baseUrl, type: "incident", eventId: incident.id });
  });

  it("maps incidents to subjects", () => {
    const subject = subjectFromEvent(config, page, "incident", incident);
    expect(subject.id).toBe("statuspage.event:https%3A%2F%2Fwww.githubstatus.com:incident:abc123");
    expect(subject.kind).toBe("statuspage.event");
    expect(subject.status).toBe("in-progress");
    expect(subject.native_status).toBe("monitoring");
    expect(subject.priority).toBe(2);
    expect(subject.custom?.event_id).toBe("abc123");
  });

  it("maps maintenance statuses", () => {
    expect(statusFromEvent("maintenance", maintenance)).toBe("ready");
    expect(statusFromEvent("maintenance", { ...maintenance, status: "in_progress" })).toBe("in-progress");
    expect(statusFromEvent("maintenance", { ...maintenance, status: "completed" })).toBe("done");
    expect(statusFromEvent("incident", { ...incident, status: "resolved" })).toBe("done");
  });

  it("extracts labels, priority, and URLs", () => {
    expect(eventId(incident)).toBe("abc123");
    expect(nativeStatus(incident)).toBe("monitoring");
    expect(priorityFromEvent({ ...incident, impact: "critical" })).toBe(0);
    expect(labelsFromEvent(page, "incident", incident)).toEqual(["incident", "monitoring", "impact:minor", "page:kctbh9vrtdwd", "GitHub", "component:Actions", "component-status:degraded_performance"]);
    expect(webUrl(config, incident)).toBe(incident.shortlink);
  });

  it("filters by query and list params", () => {
    expect(matchesConfiguredFilters(config, page, "incident", incident)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "actions" }, page, "incident", incident)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "does-not-match" }, page, "incident", incident)).toBe(false);
    expect(matchesFilters(config, page, "incident", incident, { status: ["in-progress"] })).toBe(true);
    expect(matchesFilters(config, page, "incident", incident, { labels_all: ["incident", "GitHub"] })).toBe(true);
  });

  it("normalizes timestamps", () => {
    expect(toIso("2026-05-29T10:30:00Z")).toBe("2026-05-29T10:30:00.000Z");
    expect(toIso(undefined)).toBeUndefined();
  });
});
