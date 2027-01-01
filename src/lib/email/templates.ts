import type { EmailContent } from "@/lib/email-design/render";

/** New Year feedback email, composed from Orbit's shared email design blocks. */
export function newYearFeedbackEmail(p: { firstName: string | null; surveyUrl: string }): EmailContent {
  return {
    preheader: "Happy New Year! 🎉",
    title: "Happy New Year! 🎉",
    blocks: [
      { type: "text", paragraphs: [p.firstName?.trim() ? `Hi ${p.firstName.trim()},` : "Hi there,"] },
      { type: "statement", text: "Happy New Year! 🎉" },
      { type: "text", paragraphs: [
        "Thank you for being part of Orbit. As we step into 2027, we'd love to know how we can make it more useful for your business.",
        "**Could you spare 3 minutes to share your feedback?**",
      ] },
      { type: "cta", text: "Share your feedback", url: p.surveyUrl },
      { type: "text", paragraphs: [
        "What's working? What could be better? Your answers will help shape what we improve and build next.",
        "Thank you for being here. Here's to a better 2027! 💗",
      ] },
      { type: "signoff", lines: ["With love,"] },
      { type: "text", paragraphs: ["**The Orbit Team**"] },
    ],
  };
}
