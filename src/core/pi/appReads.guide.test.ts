import { describe, expect, it } from "vitest";
import { FIRSTMATE_GUIDES, GUIDE_READ } from "../prompts/firstmateGuides";
import { APP_READS } from "./appReads";

// INA-37: the composition guide is the first mate's only way to learn where its evidence folder is.
describe("the first mate's composition guide read", () => {
  const read = (host: { firstmateEvidenceDir?: string }) =>
    APP_READS[GUIDE_READ].run(
      (() => Promise.reject(new Error("no dispatch"))) as never,
      { name: "composition" },
      host,
    ) as Promise<{ text: string }>;

  it("names the evidence folder before the guide's rules", async () => {
    const { text } = await read({ firstmateEvidenceDir: "/data/firstmate/evidence" });
    expect(text).toBe(
      `Your evidence folder is /data/firstmate/evidence. ${FIRSTMATE_GUIDES.composition}`,
    );
  });

  it("serves the guide alone where no folder is known", async () => {
    expect((await read({})).text).toBe(FIRSTMATE_GUIDES.composition);
  });
});
