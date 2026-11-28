import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANTIGRAVITY_DEFAULT_PROJECT_ID } from "../constants";
import {
  ensureProjectContext,
  getProjectIdOverride,
  invalidateProjectContextCache,
} from "./project";
import type { OAuthAuthDetails } from "./types";

function auth(refresh: string, access = "access-token"): OAuthAuthDetails {
  return { type: "oauth", refresh, access, expires: 0 };
}

function loadCodeAssistPayload(project: string | null): Response {
  return Response.json(
    project ? { cloudaicompanionProject: project } : {},
  );
}

beforeEach(() => {
  invalidateProjectContextCache();
  vi.unstubAllEnvs();
});

afterEach(() => {
  invalidateProjectContextCache();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("getProjectIdOverride", () => {
  it("returns undefined when the env var is unset or blank", () => {
    expect(getProjectIdOverride()).toBeUndefined();
    vi.stubEnv("ANTIGRAVITY_PROJECT_ID", "   ");
    expect(getProjectIdOverride()).toBeUndefined();
  });

  it("returns the trimmed value when set", () => {
    vi.stubEnv("ANTIGRAVITY_PROJECT_ID", "  my-managed-project  ");
    expect(getProjectIdOverride()).toBe("my-managed-project");
  });
});

describe("ensureProjectContext", () => {
  it("honours ANTIGRAVITY_PROJECT_ID before any discovery", async () => {
    vi.stubEnv("ANTIGRAVITY_PROJECT_ID", "pinned-project");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await ensureProjectContext(auth("refresh-1"));

    expect(result.effectiveProjectId).toBe("pinned-project");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses a managed project already embedded in the refresh token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // format: refreshToken|projectId|managedProjectId
    const result = await ensureProjectContext(auth("refresh-2||managed-embedded"));

    expect(result.effectiveProjectId).toBe("managed-embedded");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolves the account's own project via loadCodeAssist", async () => {
    const fetchMock = vi.fn().mockResolvedValue(loadCodeAssistPayload("own-managed-project"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await ensureProjectContext(auth("refresh-3"));

    expect(result.effectiveProjectId).toBe("own-managed-project");
    // The resolved project is persisted into the refresh token for next time.
    expect(result.auth.refresh).toContain("own-managed-project");
  });

  it("queries loadCodeAssist WITHOUT a duetProject hint first", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string, init: { body?: string }) => {
      bodies.push(JSON.parse(init.body ?? "{}"));
      return loadCodeAssistPayload("own-managed-project");
    });
    vi.stubGlobal("fetch", fetchMock);

    await ensureProjectContext(auth("refresh-4"));

    expect(bodies.length).toBeGreaterThan(0);
    const firstMeta = (bodies[0]?.metadata ?? {}) as Record<string, unknown>;
    // No project id was supplied, so the first lookup must not pin duetProject
    // to the shared fallback — that is what poisons discovery for the user.
    expect(firstMeta.duetProject).toBeUndefined();
  });

  it("falls back to the shared default project only when everything fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await ensureProjectContext(auth("refresh-5"));

    expect(result.effectiveProjectId).toBe(ANTIGRAVITY_DEFAULT_PROJECT_ID);
  });

  it("caches a resolved context so repeated calls do not re-fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(loadCodeAssistPayload("cached-project"));
    vi.stubGlobal("fetch", fetchMock);

    const first = await ensureProjectContext(auth("refresh-6"));
    const callsAfterFirst = fetchMock.mock.calls.length;

    // The resolved auth carries the managed project id, so re-resolving it hits
    // the cache instead of the network.
    const second = await ensureProjectContext(first.auth);

    expect(second.effectiveProjectId).toBe("cached-project");
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
  });
});
