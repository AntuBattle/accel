import type { CardPicture } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { type PlacedMedia, sendPictures } from "./placedStoryMedia";

// INA-31: a recording kept on the computer that made it is read from there, so it never goes home with the card.
describe("sendPictures", () => {
  const demo = {
    id: "t1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    kind: "mp4" as const,
    width: 64,
    height: 36,
    durationMs: 40_000,
    bytes: 1000,
    sha256: "a".repeat(64),
  };
  const picture = (extra: object): CardPicture =>
    ({
      id: "poster",
      alt: "x",
      width: 64,
      height: 36,
      group: 0,
      demo: { ...demo, ...extra },
    }) as CardPicture;

  it("sends a small recording's bytes after its poster, and a kept one not at all", async () => {
    const sent: string[] = [];
    const media: PlacedMedia = {
      task: "t1",
      tasks: {
        picture: () => ({ extension: "png", data: Buffer.from("poster") }),
        recording: () => Buffer.alloc(1000, 1),
        data: () => Buffer.alloc(0),
        discardCardCopies: () => undefined,
      } as unknown as PlacedMedia["tasks"],
      call: async (channel) => {
        sent.push(channel);
        return {};
      },
    };
    await sendPictures(media, [picture({})], new AbortController().signal);
    expect(sent).toEqual(["inf:work:picture", "inf:work:media"]);
    sent.length = 0;
    await sendPictures(
      media,
      [picture({ path: "/work/t1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mp4" })],
      new AbortController().signal,
    );
    expect(sent).toEqual(["inf:work:picture"]);
  });
});
