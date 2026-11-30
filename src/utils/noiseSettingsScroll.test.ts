import { describe, expect, it, vi } from "vitest";
import {
  NOISE_VISIBILITY_INPUT_CLASS,
  NOISE_VISIBILITY_LABEL_CLASS,
  preventNoiseCheckboxFocusScroll,
} from "./noiseSettingsScroll";

describe("noise settings scroll", () => {
  it("cancels focus on the visibility checkbox so the settings scroller stays put", () => {
    const preventDefault = vi.fn();
    preventNoiseCheckboxFocusScroll({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it("keeps the checkbox inside the row instead of clipping it off the scrollport", () => {
    expect(NOISE_VISIBILITY_LABEL_CLASS).toContain("relative");
    expect(NOISE_VISIBILITY_INPUT_CLASS).toContain("inset-0");
    expect(NOISE_VISIBILITY_INPUT_CLASS).not.toContain("sr-only");
    expect(NOISE_VISIBILITY_LABEL_CLASS).not.toContain("sr-only");
  });
});
