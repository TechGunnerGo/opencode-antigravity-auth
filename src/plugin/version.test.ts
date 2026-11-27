import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * Identity-version resolution.
 *
 * Regression: the resolver used to take the first source that answered, and the
 * auto-updater answers with a pinned 2026-05 build (`rel-hub-2.0.6`). The plugin
 * therefore advertised `Antigravity/2.0.6` indefinitely and the backend
 * answered "This version of Antigravity is no longer supported".
 *
 * Invariants under test:
 *   • the newest release wins, regardless of page order
 *   • semvers that are not release anchors are ignored
 *   • a failed, partial or regressive scrape never lowers the advertised version
 */

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const CHANGELOG_URL = "https://antigravity.google/docs/changelog"

function stubPage(html: string) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => html })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

describe("identity version fallbacks", () => {
  it("starts at the bundled floors", async () => {
    const c = await import("../constants.ts")
    expect(c.getAntigravityVersion()).toBe(c.ANTIGRAVITY_VERSION_FALLBACK)
    expect(c.getAntigravityCliVersion()).toBe(c.ANTIGRAVITY_CLI_VERSION_FALLBACK)
  })

  it("floors the hub identity at the current App release", async () => {
    const c = await import("../constants.ts")
    expect(c.compareVersions(c.ANTIGRAVITY_VERSION_FALLBACK, "2.35.2")).toBeGreaterThanOrEqual(0)
  })

  it("floors the CLI identity at the current CLI release", async () => {
    const c = await import("../constants.ts")
    expect(c.compareVersions(c.ANTIGRAVITY_CLI_VERSION_FALLBACK, "1.5.16")).toBeGreaterThanOrEqual(0)
  })
})

describe("setAntigravityVersion", () => {
  it("raises the version", async () => {
    const c = await import("../constants.ts")
    expect(c.setAntigravityVersion("9.0.0")).toBe(true)
    expect(c.getAntigravityVersion()).toBe("9.0.0")
  })

  it("ignores a lower version", async () => {
    const c = await import("../constants.ts")
    c.setAntigravityVersion("9.0.0")
    expect(c.setAntigravityVersion("1.0.0")).toBe(false)
    expect(c.getAntigravityVersion()).toBe("9.0.0")
  })

  it("ignores an equal version", async () => {
    const c = await import("../constants.ts")
    expect(c.setAntigravityVersion(c.ANTIGRAVITY_VERSION_FALLBACK)).toBe(false)
  })
})

describe("compareVersions", () => {
  it("orders numerically, not lexically", async () => {
    const { compareVersions } = await import("../constants.ts")
    expect(compareVersions("2.35.2", "2.9.9")).toBeGreaterThan(0)
    expect(compareVersions("2.9.9", "2.35.2")).toBeLessThan(0)
  })

  it("treats missing segments as zero", async () => {
    const { compareVersions } = await import("../constants.ts")
    expect(compareVersions("2.35", "2.35.0")).toBe(0)
    expect(compareVersions("2.35.1", "2.35")).toBeGreaterThan(0)
  })
})

describe("refreshAntigravityVersions", () => {
  it("adopts the newest hub and cli releases from the changelog", async () => {
    stubPage(`
      <a href="#rel-hub-2.35.2">v2.35.2</a>
      <a href="#rel-hub-2.0.6">v2.0.6</a>
      <a href="#rel-cli-1.5.16">v1.5.16</a>
      <a href="#rel-cli-1.4.0">v1.4.0</a>
    `)

    const c = await import("../constants.ts")
    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getAntigravityVersion()).toBe("2.35.2")
    expect(c.getAntigravityCliVersion()).toBe("1.5.16")
  })

  it("picks the maximum even when the page is not ordered newest-first", async () => {
    stubPage(`
      <a href="#rel-hub-2.34.0">v2.34.0</a>
      <a href="#rel-hub-2.40.0">v2.40.0</a>
      <a href="#rel-hub-2.35.2">v2.35.2</a>
      <a href="#rel-cli-1.4.0">v1.4.0</a>
      <a href="#rel-cli-1.7.2">v1.7.2</a>
      <a href="#rel-cli-1.5.16">v1.5.16</a>
    `)

    const c = await import("../constants.ts")
    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getAntigravityVersion()).toBe("2.40.0")
    expect(c.getAntigravityCliVersion()).toBe("1.7.2")
  })

  it("ignores semvers that are not release anchors", async () => {
    // The real changelog's first semver is an Astro build artifact.
    stubPage(`
      <meta name="generator" content="astro 7.3.5">
      <script src="/_astro/index.9.1.2.js"></script>
      <a href="#rel-hub-2.35.2">v2.35.2</a>
    `)

    const c = await import("../constants.ts")
    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getAntigravityVersion()).toBe("2.35.2")
  })

  it("consults only the changelog — never the pinned auto-updater", async () => {
    const fetchMock = stubPage(`<a href="#rel-hub-2.35.2">v2.35.2</a>`)

    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    const urls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls).toEqual([CHANGELOG_URL])
  })

  it("keeps the floors when the fetch throws", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unreachable")))

    const c = await import("../constants.ts")
    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getAntigravityVersion()).toBe(c.ANTIGRAVITY_VERSION_FALLBACK)
    expect(c.getAntigravityCliVersion()).toBe(c.ANTIGRAVITY_CLI_VERSION_FALLBACK)
  })

  it("keeps the floors when the response is not ok", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => "" }),
    )

    const c = await import("../constants.ts")
    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getAntigravityVersion()).toBe(c.ANTIGRAVITY_VERSION_FALLBACK)
    expect(c.getAntigravityCliVersion()).toBe(c.ANTIGRAVITY_CLI_VERSION_FALLBACK)
  })

  it("never downgrades below a previously resolved version", async () => {
    const c = await import("../constants.ts")
    c.setAntigravityVersion("3.0.0")
    stubPage(`<a href="#rel-hub-2.35.2">v2.35.2</a>`)

    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getAntigravityVersion()).toBe("3.0.0")
  })

  it("rate-limits unforced refreshes", async () => {
    const fetchMock = stubPage(`<a href="#rel-hub-2.35.2">v2.35.2</a>`)

    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })
    await refreshAntigravityVersions()

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("coalesces concurrent refreshes into one request", async () => {
    const fetchMock = stubPage(`<a href="#rel-hub-2.35.2">v2.35.2</a>`)

    const { refreshAntigravityVersions } = await import("./version.ts")
    await Promise.all([
      refreshAntigravityVersions({ force: true }),
      refreshAntigravityVersions({ force: true }),
    ])

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("isVersionGateError", () => {
  it("recognises the backend's rejection", async () => {
    const { isVersionGateError } = await import("./version.ts")
    const message =
      "This version of Antigravity is no longer supported. Please download and install the latest version at https://antigravity.google/download to continue using the agent and unlock our latest models, including Gemini 4 Argon on eligible plans."
    expect(isVersionGateError(message)).toBe(true)
  })

  it("recognises the rejection when only the download link survives", async () => {
    const { isVersionGateError } = await import("./version.ts")
    expect(
      isVersionGateError("Antigravity: see https://antigravity.google/download"),
    ).toBe(true)
  })

  it("ignores unrelated errors", async () => {
    const { isVersionGateError } = await import("./version.ts")
    expect(isVersionGateError("Rate limit exceeded for model gemini-3-pro")).toBe(false)
    expect(isVersionGateError("Prompt is too long")).toBe(false)
  })

  it("ignores the phrase when the product is not named", async () => {
    const { isVersionGateError } = await import("./version.ts")
    expect(isVersionGateError("This endpoint is no longer supported")).toBe(false)
  })
})

describe("identity headers track the resolved versions", () => {
  it("advertises the resolved hub version in every hub identity", async () => {
    stubPage(`<a href="#rel-hub-2.41.0">v2.41.0</a>`)

    const c = await import("../constants.ts")
    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getAntigravityHeaders()["User-Agent"]).toContain("Antigravity/2.41.0")
    expect(c.getRandomizedHeaders("antigravity")["User-Agent"]).toContain("antigravity/2.41.0")
  })

  it("advertises the resolved cli version in every CLI identity", async () => {
    stubPage(`<a href="#rel-cli-1.6.0">v1.6.0</a>`)

    const c = await import("../constants.ts")
    const { refreshAntigravityVersions } = await import("./version.ts")
    await refreshAntigravityVersions({ force: true })

    expect(c.getArgonCliUserAgent()).toContain("antigravity/cli/1.6.0 ")
    expect(c.getCliUserAgent()).toContain("antigravity/cli/1.6.0 ")
  })
})
