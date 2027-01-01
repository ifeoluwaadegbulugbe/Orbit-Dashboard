import assert from "node:assert/strict";
import test from "node:test";
import { newYearFeedbackEmail } from "./templates.ts";

function copyBlocks(content: ReturnType<typeof newYearFeedbackEmail>): string[] {
  return content.blocks.flatMap((block) => {
    switch (block.type) {
      case "text": return block.paragraphs;
      case "statement": return [block.text];
      case "cta": return [block.text, block.url];
      case "signoff": return block.lines;
      default: return [];
    }
  });
}

test("New Year feedback copy, order, CTA and test greeting match the approved text", () => {
  const content = newYearFeedbackEmail({ firstName: "Ifeoluwa", surveyUrl: "https://tally.so/r/RWR1b9" });

  assert.equal(content.title, "Happy New Year! 🎉");
  assert.deepEqual(copyBlocks(content), [
    "Hi Ifeoluwa,",
    "Happy New Year! 🎉",
    "Thank you for being part of Orbit. As we step into 2027, we'd love to know how we can make it more useful for your business.",
    "**Could you spare 3 minutes to share your feedback?**",
    "Share your feedback",
    "https://tally.so/r/RWR1b9",
    "What's working? What could be better? Your answers will help shape what we improve and build next.",
    "Thank you for being here. Here's to a better 2027! 💗",
    "With love,",
    "**The Orbit Team**",
  ]);
});

test("New Year feedback greeting falls back to Hi there", () => {
  const content = newYearFeedbackEmail({ firstName: null, surveyUrl: "https://tally.so/r/RWR1b9" });
  assert.deepEqual(content.blocks[0], { type: "text", paragraphs: ["Hi there,"] });
});
