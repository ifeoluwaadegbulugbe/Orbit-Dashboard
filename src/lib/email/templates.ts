import type { EmailContent } from "@/lib/email-design/render";

/** New Year feedback email, composed from Orbit's shared email design blocks. */
export function newYearFeedbackEmail(p: { firstName: string | null; surveyUrl: string }): EmailContent {
  return {
    preheader: "A quick 3-minute survey to help us make Orbit more useful for your business.",
    eyebrow: "A note from Orbit",
    title: "Happy New Year from Orbit! 💗",
    blocks: [
      { type: "text", paragraphs: [
        p.firstName?.trim() ? `Hi ${p.firstName.trim()},` : "Hi there,",
        "Happy New Year! 🎉",
        "First, thank you for being part of Orbit.",
        "Whether you've been using Orbit regularly, just signed up, or haven't had the chance to explore it properly, we're glad you're here.",
        "As we step into 2027, we're thinking about how to make Orbit genuinely useful for the people it's built for: business owners like you.",
        "We know there's still work to do. We want to make managing your clients, bookings, payments and everyday business operations easier, and the best way to do that is to hear directly from you.",
        "So, we'd love to ask you a few questions.",
        "What's working? What's confusing? What do you wish Orbit could do better? And what's stopping you from using it more?",
        "We've put together a short survey that takes about 3 minutes to complete.",
      ] },
      { type: "cta", text: "Share your feedback", url: p.surveyUrl },
      { type: "text", paragraphs: [
        "Your answers will help us make better decisions about what we improve, what we build next, and how we make Orbit work better for your business.",
        "Thank you for giving us a chance to be part of your business journey.",
        "Here's to building better things together in 2027. 💗",
      ] },
      { type: "signoff", lines: ["With love,", "The Orbit Team"] },
    ],
  };
}
