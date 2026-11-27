import { describe, it, expect, vi } from "vitest"
import {
  ANTIGRAVITY_CLI_VERSION_FALLBACK,
  ANTIGRAVITY_VERSION_FALLBACK,
  ANTIGRAVITY_ENDPOINT_DAILY,
  ANTIGRAVITY_ENDPOINT_FALLBACKS,
  compareVersions,
  getArgonCliUserAgent,
  getCliUserAgent,
  getRandomizedHeaders,
  setAntigravityVersion,
  type HeaderSet,
} from "./constants.ts"

describe("Antigravity CLI identity", () => {
  it("presents the resolved CLI version on the Argon route", () => {
    expect(getArgonCliUserAgent()).toMatch(/^antigravity\/cli\/\d+\.\d+\.\d+ \(aidev_client; /)
    expect(getArgonCliUserAgent()).toContain("auth_method=consumer")
  })

  it("presents the resolved CLI version on the Gemini 3.8 route", () => {
    expect(getCliUserAgent()).toMatch(/^antigravity\/cli\/\d+\.\d+\.\d+ \(aidev_client; /)
    expect(getCliUserAgent()).toContain("auth_method=consumer")
  })

  it("reads the version at call time, not at import time", async () => {
    vi.resetModules()
    const fresh = await import("./constants.ts")
    const before = fresh.getArgonCliUserAgent()
    fresh.setAntigravityCliVersion("9.9.9")
    expect(before).not.toContain("9.9.9")
    expect(fresh.getArgonCliUserAgent()).toContain("antigravity/cli/9.9.9 ")
  })
})

describe("identity version floors", () => {
  it("floors the hub identity at the current App release", () => {
    expect(compareVersions(ANTIGRAVITY_VERSION_FALLBACK, "2.35.2")).toBeGreaterThanOrEqual(0)
  })

  it("floors the CLI identity at the current CLI release", () => {
    expect(compareVersions(ANTIGRAVITY_CLI_VERSION_FALLBACK, "1.5.16")).toBeGreaterThanOrEqual(0)
  })

  it("never regresses the hub identity", () => {
    expect(setAntigravityVersion("0.0.1")).toBe(false)
  })
})

describe("Antigravity generation endpoints", () => {
  it("uses only the current Daily endpoint", () => {
    expect(ANTIGRAVITY_ENDPOINT_FALLBACKS).toEqual([
      ANTIGRAVITY_ENDPOINT_DAILY,
    ])
    expect(ANTIGRAVITY_ENDPOINT_DAILY).toBe("https://daily-cloudcode-pa.googleapis.com")
  })
})

describe("getRandomizedHeaders", () => {
  describe("antigravity style", () => {
    it("returns all three headers", () => {
      const headers = getRandomizedHeaders("antigravity")
      expect(headers["User-Agent"]).toBeDefined()
      expect(headers["X-Goog-Api-Client"]).toBeDefined()
      expect(headers["Client-Metadata"]).toBeDefined()
    })

    it("returns User-Agent in antigravity format", () => {
      const headers = getRandomizedHeaders("antigravity")
      expect(headers["User-Agent"]).toMatch(/^antigravity\//)
    })

    it("aligns Client-Metadata platform with User-Agent platform", () => {
      for (let i = 0; i < 50; i++) {
        const headers = getRandomizedHeaders("antigravity")
        const ua = headers["User-Agent"]!
        const metadata = JSON.parse(headers["Client-Metadata"]!)
        if (ua.includes("windows/")) {
          expect(metadata.platform).toBe("WINDOWS")
        } else {
          expect(metadata.platform).toBe("MACOS")
        }
      }
    })

    it("never produces a linux User-Agent", () => {
      for (let i = 0; i < 50; i++) {
        const headers = getRandomizedHeaders("antigravity")
        expect(headers["User-Agent"]).not.toMatch(/linux\//)
      }
    })
  })
})

describe("HeaderSet type", () => {
  it("allows omitting X-Goog-Api-Client and Client-Metadata", () => {
    const headers: HeaderSet = {
      "User-Agent": "test",
    }
    expect(headers["User-Agent"]).toBe("test")
    expect(headers["X-Goog-Api-Client"]).toBeUndefined()
    expect(headers["Client-Metadata"]).toBeUndefined()
  })

  it("allows including all three headers", () => {
    const headers: HeaderSet = {
      "User-Agent": "test",
      "X-Goog-Api-Client": "test-client",
      "Client-Metadata": "test-metadata",
    }
    expect(headers["User-Agent"]).toBe("test")
    expect(headers["X-Goog-Api-Client"]).toBe("test-client")
    expect(headers["Client-Metadata"]).toBe("test-metadata")
  })
})
