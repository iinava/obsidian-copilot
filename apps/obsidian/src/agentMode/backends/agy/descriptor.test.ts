import { getSettings, setSettings } from "@/settings/model";
import { AgyBackendDescriptor } from "./descriptor";

describe("AgyBackendDescriptor", () => {
  it("does not trigger subscribeInstallState on unrelated settings changes", () => {
    const original = getSettings().agentMode;
    const listener = jest.fn();
    const unsub = AgyBackendDescriptor.subscribeInstallState(listener);
    try {
      setSettings((cur) => ({
        agentMode: {
          ...cur.agentMode,
          backends: {
            ...cur.agentMode.backends,
            agy: {
              ...cur.agentMode.backends?.agy,
              defaultModel: { baseModelId: "gemini-4-hydrogen", effort: "low" },
            },
          },
        },
      }));
      expect(listener).not.toHaveBeenCalled();

      setSettings((cur) => ({
        agentMode: {
          ...cur.agentMode,
          backends: {
            ...cur.agentMode.backends,
            agy: {
              ...cur.agentMode.backends?.agy,
              binaryPath: "/custom/agy",
            },
          },
        },
      }));
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
      setSettings(() => ({ agentMode: original }));
    }
  });

  it("returns referentially stable InstallState objects", () => {
    const settings = getSettings();
    const first = AgyBackendDescriptor.getInstallState(settings);
    const second = AgyBackendDescriptor.getInstallState(settings);
    expect(first).toBe(second);
  });

  it("encodes and decodes effort-suffixed agy model wire IDs", () => {
    const encoded = AgyBackendDescriptor.wire.encode({
      baseModelId: "gemini-4-hydrogen",
      effort: "low",
    });
    expect(encoded).toBe("gemini-4-hydrogen-low");
    expect(AgyBackendDescriptor.wire.decode(encoded)).toEqual({
      selection: { baseModelId: "gemini-4-hydrogen", effort: "low" },
      provider: "google",
    });
  });
});
