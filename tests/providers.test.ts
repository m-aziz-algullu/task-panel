// The provider catalog of the API key method.
import { describe, expect, it } from "vitest";
import {
  AGENT_PROVIDERS,
  agentProvider,
  needsKey,
  providerName,
  serverAddress,
  usualAddress,
} from "@/lib/agent/providers";

const ollama = agentProvider("ollama")!;
const lmstudio = agentProvider("lmstudio")!;
const custom = agentProvider("taskpanel-custom")!;

describe("provider catalog", () => {
  it("has every provider once, with what its form needs", () => {
    expect(new Set(AGENT_PROVIDERS.map((provider) => provider.id)).size).toBe(AGENT_PROVIDERS.length);
    for (const provider of AGENT_PROVIDERS) {
      if (provider.group === "local" || provider.group === "custom") {
        expect(provider.server, provider.id).toBeDefined();
        expect(needsKey(provider), provider.id).toBe(false);
      } else {
        expect(provider.models.length, provider.id).toBeGreaterThan(0);
        expect(needsKey(provider), provider.id).toBe(true);
      }
      for (const model of provider.models) expect(model, provider.id).toMatch(/^\S+$/);
      if (provider.keyUrl) expect(provider.keyUrl, provider.id).toMatch(/^https:\/\//);
    }
  });

  it("offers the ones people ask for first", () => {
    const popular = AGENT_PROVIDERS.filter((provider) => provider.group === "popular").map((provider) => provider.id);
    expect(popular).toEqual(expect.arrayContaining(["deepseek", "openai", "anthropic", "google"]));
  });

  it("names providers, also one that is no longer in it", () => {
    expect(providerName("deepseek")).toBe("DeepSeek");
    expect(providerName("gone")).toBe("gone");
    expect(agentProvider(null)).toBeNull();
  });
});

describe("a server's address", () => {
  it("leaves the usual ones as they are", () => {
    for (const provider of AGENT_PROVIDERS.filter((entry) => entry.server?.baseUrl)) {
      expect(serverAddress(provider, provider.server!.baseUrl), provider.id).toBe(provider.server!.baseUrl);
    }
  });

  it("completes what people type", () => {
    expect(serverAddress(ollama, " localhost:11434/ ")).toBe("http://localhost:11434");
    // Ollama is asked over its own API, where tool calls are reliable.
    expect(serverAddress(ollama, "http://10.0.0.5:11434/v1/")).toBe("http://10.0.0.5:11434");
    expect(serverAddress(lmstudio, "http://10.0.0.5:1234")).toBe("http://10.0.0.5:1234/v1");
    expect(serverAddress(custom, "https://ai.example.com/openai/v2/")).toBe("https://ai.example.com/openai/v2");
  });

  it("refuses what isn't a plain http address", () => {
    for (const typed of ["", "   ", "ftp://10.0.0.5", "file:///etc/passwd", "http://", "http://me:secret@host", "http://host/?key=1", "http://a b"]) {
      expect(serverAddress(custom, typed), typed).toBeNull();
    }
  });

  it("points at the computer around the container", () => {
    expect(usualAddress(ollama, true)).toBe("http://host.docker.internal:11434");
    expect(usualAddress(ollama, false)).toBe("http://127.0.0.1:11434");
    expect(usualAddress(custom, true)).toBe("");
  });
});
