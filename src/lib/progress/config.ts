/**
 * Orbit gamification - every number and definition in one place.
 * Change XP values, level thresholds, achievements, setup steps or rewards
 * here; the engine (engine.ts), server sync (server.ts) and database
 * triggers (migration 030, which mirrors XP.* for instant awards) follow.
 */

/** XP per real business activity. Keep XP.client..XP.followUp in step with migration 030's triggers. */
export const XP = {
  serviceFirst: 20,
  client: 15,
  bookingCompleted: 25,
  paymentRecorded: 20,
  invoiceSent: 15,
  followUp: 10,
  analyticsReviewed: 20,
  dailyMission: 15,
  weeklyChallenge: 50,
  setupComplete: 100,
} as const;

export const LEVELS = [
  { level: 1, name: "Starter", xp: 0 },
  { level: 2, name: "Growing Business", xp: 200 },
  { level: 3, name: "Business Builder", xp: 500 },
  { level: 4, name: "Business Manager", xp: 1000 },
  { level: 5, name: "Business Pro", xp: 2000 },
  { level: 6, name: "Business Legend", xp: 4000 },
] as const;

/** Streak: active days in a row, where up to this many quiet days in a row don't break it. */
export const STREAK_GRACE_DAYS = 2;
export const STREAK_MILESTONES = [3, 7, 14, 30];

/* ── Business Builder (setup) ─────────────────────────────────────────── */

export type BuilderStepId = "business_name" | "logo" | "service" | "client" | "booking_page" | "payment" | "invoice";
export const BUILDER_STEPS: { id: BuilderStepId; label: string; href: string }[] = [
  { id: "business_name", label: "Add your business name", href: "/profile" },
  { id: "logo", label: "Upload your business logo", href: "/profile" },
  { id: "service", label: "Add your first service", href: "/services" },
  { id: "client", label: "Add your first client", href: "/clients/new" },
  { id: "booking_page", label: "Set up your booking page", href: "/booking-link" },
  { id: "payment", label: "Record your first payment", href: "/payments/new" },
  { id: "invoice", label: "Send your first invoice", href: "/payments/new" },
];

/* ── Achievements ─────────────────────────────────────────────────────── */

export type AchievementCategory = "getting_started" | "growing" | "consistency" | "management";
export const CATEGORY_LABEL: Record<AchievementCategory, string> = {
  getting_started: "Getting started",
  growing: "Growing business",
  consistency: "Consistency",
  management: "Business management",
};

/** What an achievement measures (engine.ts turns records into these numbers). */
export type Metric =
  | "clients" | "services" | "profileComplete" | "bookingsDone" | "revenue" | "followUps"
  | "streakDays" | "weekStreak" | "monthActiveDays" | "invoices" | "paymentsRecorded" | "setupDone" | "repeatClients";

export type Accent = "lavender" | "mint" | "orange" | "pink";

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  /** Why it matters - shown when it unlocks. */
  why: string;
  category: AchievementCategory;
  icon: string; // lucide icon name, mapped in the UI
  accent: Accent;
  metric: Metric;
  target: number;
  xp: number;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  // Getting started
  { id: "first_steps", name: "First Steps", description: "Add your first client", why: "Every business is built one client at a time.", category: "getting_started", icon: "user-plus", accent: "lavender", metric: "clients", target: 1, xp: 20 },
  { id: "service_ready", name: "Service Ready", description: "Create your first service", why: "Clients can now see exactly what you offer.", category: "getting_started", icon: "scissors", accent: "pink", metric: "services", target: 1, xp: 20 },
  { id: "open_for_business", name: "Open for Business", description: "Complete your business profile", why: "Your business looks the part to new clients.", category: "getting_started", icon: "store", accent: "orange", metric: "profileComplete", target: 1, xp: 30 },
  { id: "first_booking", name: "First Booking", description: "Complete your first booking", why: "Someone trusted you with their time. That's the start of something.", category: "getting_started", icon: "calendar-check", accent: "mint", metric: "bookingsDone", target: 1, xp: 30 },
  { id: "first_payment", name: "First Payment", description: "Record your first payment", why: "Money in, tracked properly from day one.", category: "getting_started", icon: "wallet", accent: "mint", metric: "paymentsRecorded", target: 1, xp: 30 },
  // Growing business
  { id: "repeat_customer", name: "They Came Back", description: "Get your first repeat customer", why: "Repeat customers are the heart of a lasting business.", category: "growing", icon: "repeat", accent: "pink", metric: "repeatClients", target: 1, xp: 50 },
  { id: "fully_booked", name: "Fully Booked", description: "Complete 10 bookings", why: "Ten clients trusted you with their time.", category: "growing", icon: "calendar-heart", accent: "lavender", metric: "bookingsDone", target: 10, xp: 100 },
  { id: "client_collector", name: "Client Collector", description: "Add 25 clients", why: "Your client list is becoming a real asset.", category: "growing", icon: "users", accent: "lavender", metric: "clients", target: 25, xp: 100 },
  { id: "money_moves", name: "Money Moves", description: "Record 100,000 in revenue", why: "Every naira tracked is a naira you can plan with.", category: "growing", icon: "trending-up", accent: "mint", metric: "revenue", target: 100_000, xp: 100 },
  { id: "customer_keeper", name: "Customer Keeper", description: "Complete 10 client follow-ups", why: "Following up is how clients become regulars.", category: "growing", icon: "heart-handshake", accent: "pink", metric: "followUps", target: 10, xp: 100 },
  { id: "client_magnet", name: "Client Magnet", description: "Add 50 clients", why: "Fifty people chose your business.", category: "growing", icon: "magnet", accent: "orange", metric: "clients", target: 50, xp: 150 },
  { id: "booking_machine", name: "Booking Machine", description: "Complete 100 bookings", why: "A hundred appointments. You run a real operation now.", category: "growing", icon: "rocket", accent: "orange", metric: "bookingsDone", target: 100, xp: 250 },
  // Consistency
  { id: "three_day_momentum", name: "Three-Day Momentum", description: "Stay active 3 days in a row", why: "Small steps, every day.", category: "consistency", icon: "flame", accent: "orange", metric: "streakDays", target: 3, xp: 30 },
  { id: "seven_day_consistency", name: "Seven-Day Consistency", description: "Stay active 7 days in a row", why: "A whole week of running your business properly.", category: "consistency", icon: "flame", accent: "orange", metric: "streakDays", target: 7, xp: 60 },
  { id: "four_weeks_strong", name: "Four Weeks Strong", description: "Stay active 4 weeks in a row", why: "A month of steady habits. This is how businesses grow.", category: "consistency", icon: "calendar-range", accent: "lavender", metric: "weekStreak", target: 4, xp: 100 },
  { id: "monthly_manager", name: "Monthly Manager", description: "Be active on 20 days in one month", why: "Orbit is part of how you run things now.", category: "consistency", icon: "medal", accent: "mint", metric: "monthActiveDays", target: 20, xp: 150 },
  // Business management
  { id: "invoice_pro", name: "Invoice Pro", description: "Send 20 invoices", why: "Clear invoices get you paid faster.", category: "management", icon: "receipt", accent: "pink", metric: "invoices", target: 20, xp: 100 },
  { id: "payment_tracker", name: "Payment Tracker", description: "Record 25 payments", why: "You always know where your money stands.", category: "management", icon: "badge-check", accent: "mint", metric: "paymentsRecorded", target: 25, xp: 100 },
  { id: "organised_business", name: "Organised Business", description: "Complete all setup tasks", why: "Everything in its place. Your business is fully set up.", category: "management", icon: "layout-grid", accent: "lavender", metric: "setupDone", target: BUILDER_STEPS.length, xp: XP.setupComplete },
];

/* ── Rewards ──────────────────────────────────────────────────────────── */

export type RewardKind = "theme" | "badge";
export interface RewardDef {
  id: string;
  name: string;
  description: string;
  kind: RewardKind;
  /** Unlocked by this achievement. */
  unlockedBy: string;
  /** For themes: the booking page colours (white button text stays readable). */
  theme?: { swatch: string; primary: string; dark: string; subtle: string };
}

export const REWARDS: RewardDef[] = [
  { id: "theme_lavender", name: "Lavender booking page", description: "A soft lavender look for your public booking page.", kind: "theme", unlockedBy: "organised_business",
    theme: { swatch: "#BDA7F5", primary: "#6E54C9", dark: "#563EA8", subtle: "#F3EEFE" } },
  { id: "theme_mint", name: "Mint booking page", description: "A fresh mint look for your public booking page.", kind: "theme", unlockedBy: "fully_booked",
    theme: { swatch: "#A9E8CB", primary: "#1F7A55", dark: "#165C40", subtle: "#EAF8F1" } },
  { id: "theme_orange", name: "Sunset booking page", description: "A warm orange look for your public booking page.", kind: "theme", unlockedBy: "four_weeks_strong",
    theme: { swatch: "#FFA044", primary: "#B85A00", dark: "#8F4500", subtle: "#FFF1E2" } },
  { id: "badge_trusted", name: "Trusted by 25+ clients", description: "A badge on your booking page that shows clients you're established.", kind: "badge", unlockedBy: "client_collector" },
  { id: "badge_hundred", name: "100 bookings badge", description: "Show off 100 completed bookings on your booking page.", kind: "badge", unlockedBy: "booking_machine" },
];
