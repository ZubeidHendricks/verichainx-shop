import { describe, expect, it } from "vitest";

import { cleanFeatures, scaleBox, validPrompt } from "@/lib/ai/fingerprint";
import { bestDetection, parseSamOutput, toImageBox } from "@/lib/ai/sam";

const SAM = "<0f>0<|box;x1=10;y1=20;x2=110;y2=220;w=1000;h=800|><|mask;x=0;y=0;data=2,2,~AB|>,3<|box;x1=0;y1=0;x2=50;y2=50;w=1000;h=800;c=0.9|><|mask;x=0;y=0;c=0.9;data=2,2,!CD|>";

describe("SAM 3.1 output (port of globalchain/sam.py)", () => {
  it("parses every box and keeps the largest", () => {
    const dets = parseSamOutput(`noise\n${SAM}`);
    expect(dets.map((d) => d.objectId)).toEqual([0, 3]);
    expect(bestDetection(dets)?.objectId).toBe(0);
  });
  it("rescales boxes into the image frame", () => {
    const [d] = parseSamOutput(SAM);
    const box = toImageBox(d, { width: 500, height: 400 } as never);
    expect(box).toEqual({ x1: 5, y1: 10, x2: 55, y2: 110 });
  });
});

describe("feature prompts", () => {
  it("allows one concept per prompt", () => {
    expect(validPrompt("brass clasp")).toBe(true);
    expect(validPrompt("clasp and stamp")).toBe(false);
    expect(validPrompt("clasp, stamp")).toBe(false);
    expect(validPrompt("a very long prompt naming far too many words")).toBe(false);
  });
  it("drops duplicates and invalid prompts, caps at six", () => {
    const f = (name: string, sam_prompt: string) => ({ name, sam_prompt, why: "", photo: 9 });
    const out = cleanFeatures([f("Stamp", "leather stamp"), f("stamp", "logo stamp"), f("Bad", "x or y"), ...Array.from({ length: 8 }, (_, i) => f(`F${i}`, `thing ${i}`))], 2);
    expect(out[0]).toMatchObject({ name: "Stamp", photo: 1 });
    expect(out.find((x) => x.name === "Bad")).toBeUndefined();
    expect(out).toHaveLength(6);
  });
  it("scales 0-1000 boxes and rejects degenerate ones", () => {
    expect(scaleBox([100, 200, 300, 400], { width: 1000, height: 500 } as never)).toEqual({ x1: 100, y1: 100, x2: 300, y2: 200 });
    expect(scaleBox([100, 100, 105, 400], { width: 1000, height: 500 } as never)).toBeNull();
  });
});
