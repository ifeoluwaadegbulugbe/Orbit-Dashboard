/**
 * Orbit gamification engine - pure functions over a business's real records.
 *
 * Runs on the server (server.ts) to decide what's been earned; the result is
 * then stored and awarded idempotently. Nothing here counts opening the app:
 * only clients, bookings, payments, invoices, follow-ups and setup.
 * Definitions and numbers live in config.ts.
 */

import { ymdInZone } from "../time/ymd.ts";
import {
  ACHIEVEMENTS, BUILDER_STEPS, LEVELS, STREAK_GRACE_DAYS, XP,
  type AchievementDef, type BuilderStepId, type Metric,
} from "./config.ts";

/* ── inputs ───────────────────────────────────────────────────────────── */

export interface GClient { id: string; name: string; phone?: string | null; email?: string | null; instagram?: string | null; tiktok?: string | null; status?: string | null; last_contacted?: string | null; created_at: string }
export interface GBooking { id: string; client_id: string; title: string; date: string; status: string; created_at: string }
export interface GPayment { id: string; client_id: string; booking_id?: string | null; amount: number; paid_amount?: number | null; status: string; date: string; created_at: string; payment_completed_at?: string | null }
export interface GReminder { id: string; client_id?: string | null; is_done: boolean; due_date: string; created_at: string }
export interface GService { name: string; price: string }

export interface EngineInput {
  clients: GClient[];
  bookings: GBooking[];
  payments: GPayment[];
  reminders: GReminder[];
  services: GService[];
  profile: { businessName: boolean; logo: boolean; bookingLinkLive: boolean; businessType?: string | null };
  /** Days with real activity (YYYY-MM-DD, owner's time zone), from activity_days. */
  activeDays: string[];
  timeZone?: string | null;
  now?: Date;
}

/* ── dates ────────────────────────────────────────────────────────────── */

const DAY = 86_400_000;
export function tzOf(tz?: string | null): string {
  try { if (tz) { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } } catch { /* fall through */ }
  return "Africa/Lagos";
}
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Monday of the week containing the date. */
export function weekStart(d: string): string {
  const back = (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(d, -back);
}

/* ── what counts ──────────────────────────────────────────────────────── */

/** A booking that happened: marked completed, or confirmed and its day has passed. */
export const isDone = (b: GBooking, today: string) => b.status === "completed" || (b.status === "confirmed" && b.date < today);
/** Money actually received (failed, refunded and unpaid invoices don't count). */
export const isRecorded = (p: GPayment) => p.status === "paid" || (p.status === "partial" && Number(p.paid_amount) > 0);
const paidOn = (p: GPayment, tz: string) => (p.payment_completed_at ? ymdInZone(p.payment_completed_at, tz) : p.date);
const received = (p: GPayment) => (p.status === "paid" ? Number(p.paid_amount ?? p.amount) : Number(p.paid_amount ?? 0)) || 0;
export const hasContact = (c: GClient) => !!(c.phone?.trim() || c.email?.trim() || c.instagram || c.tiktok);

/* ── levels ───────────────────────────────────────────────────────────── */

export function levelFor(xp: number) {
  let i = 0;
  while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].xp) i++;
  const cur = LEVELS[i], next = LEVELS[i + 1] ?? null;
  return {
    level: cur.level, name: cur.name, xp,
    next: next ? { level: next.level, name: next.name, xp: next.xp } : null,
    toNext: next ? next.xp - xp : 0,
    pct: next ? Math.min(100, Math.round(((xp - cur.xp) / (next.xp - cur.xp)) * 100)) : 100,
  };
}

/* ── streaks (forgiving) ──────────────────────────────────────────────── */

/**
 * Active days in a row, where up to STREAK_GRACE_DAYS quiet days in a row
 * don't break it - a rest day isn't a failure. Today not being active yet
 * never breaks it either.
 */
export function dayStreak(days: Set<string>, today: string): number {
  let n = 0, quiet = 0, d = today;
  for (let i = 0; i < 400; i++, d = addDays(d, -1)) {
    if (days.has(d)) { n++; quiet = 0; continue; }
    if (d === today) continue;
    if (++quiet > STREAK_GRACE_DAYS) break;
  }
  return n;
}
/** Weeks in a row with any real activity (this week doesn't count against you until it's over). */
export function weekStreak(days: Set<string>, today: string): number {
  const weeks = new Set([...days].map(weekStart));
  let w = weekStart(today);
  if (!weeks.has(w)) w = addDays(w, -7);
  let n = 0;
  while (weeks.has(w)) { n++; w = addDays(w, -7); }
  return n;
}

/* ── output types ─────────────────────────────────────────────────────── */

export type Stats = Record<Metric, number>;
export interface AchievementState { def: AchievementDef; current: number; met: boolean; pct: number }
export interface BuilderStep { id: BuilderStepId; label: string; href: string; done: boolean }

/** A mission and what to check later to verify it was really done. */
export interface MissionPlan {
  key: string;
  type: "answer_requests" | "chase_payment" | "setup_step" | "reconnect" | "add_contact" | "invoice_booking";
  title: string;
  detail: string;
  icon: string;
  href: string;
  cta: string;
  xp: number;
  subject: { ids?: string[]; step?: BuilderStepId; at?: string };
}

export type TaskMetric = "bookings" | "payments" | "clients" | "followups" | "invoices";
export interface ChallengeTask { metric: TaskMetric; label: string; target: number; current: number; href: string }
export interface ChallengePlan { key: string; title: string; theme: string; tasks: { metric: TaskMetric; label: string; target: number; href: string }[] }

export interface HealthDimension { id: string; label: string; score: number | null; max: 20; tip: string | null; href: string }
export interface Health { score: number; label: string; dimensions: HealthDimension[]; doingWell: string[]; improve: { text: string; href: string }[] }

export interface RecapBase {
  month: string; label: string; revenue: number; payments: number; bookings: number; newClients: number;
  returningClients: number; invoices: number; topService: string | null; busiestDay: string | null;
}

/* ── the snapshot ─────────────────────────────────────────────────────── */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function snapshot(input: EngineInput) {
  const tz = tzOf(input.timeZone);
  const now = input.now ?? new Date();
  const today = ymdInZone(now, tz);
  const { clients, bookings, payments, reminders } = input;

  const done = bookings.filter((b) => isDone(b, today));
  const recorded = payments.filter(isRecorded);
  const days = new Set(input.activeDays);

  const perClient = new Map<string, number>();
  for (const b of done) perClient.set(b.client_id, (perClient.get(b.client_id) ?? 0) + 1);

  const builderDone = builderState(input);
  const builder: BuilderStep[] = BUILDER_STEPS.map((s) => ({ ...s, done: builderDone[s.id] }));
  const setupDone = builder.filter((s) => s.done).length;

  const monthCounts = new Map<string, number>();
  for (const d of days) monthCounts.set(d.slice(0, 7), (monthCounts.get(d.slice(0, 7)) ?? 0) + 1);

  const stats: Stats = {
    clients: clients.length,
    services: input.services.length,
    profileComplete: input.profile.businessName && input.profile.logo && input.profile.bookingLinkLive ? 1 : 0,
    bookingsDone: done.length,
    revenue: recorded.reduce((s, p) => s + received(p), 0),
    followUps: reminders.filter((r) => r.is_done).length,
    streakDays: dayStreak(days, today),
    weekStreak: weekStreak(days, today),
    monthActiveDays: Math.max(0, ...monthCounts.values()),
    invoices: payments.length,
    paymentsRecorded: recorded.length,
    setupDone,
    repeatClients: [...perClient.values()].filter((n) => n >= 2).length,
  };

  const achievements: AchievementState[] = ACHIEVEMENTS.map((def) => {
    const current = stats[def.metric];
    return { def, current: Math.min(current, def.target), met: current >= def.target, pct: Math.min(100, Math.round((current / def.target) * 100)) };
  });

  return {
    today, tz, stats, builder,
    setupPct: Math.round((setupDone / BUILDER_STEPS.length) * 100),
    achievements,
    missions: planMissions(input, today, builder, done),
    planChallenge: (week: string) => planChallenge(input, week, done, recorded, tz),
    challengeProgress: (plan: ChallengePlan, week: string) => challengeProgress(plan, week, input, done, recorded, tz),
    health: health(input, today, stats, builder),
    recap: (month: string) => recapFor(month, input, done, recorded, tz),
    week: weekCalendar(days, today),
  };
}
export type Snapshot = ReturnType<typeof snapshot>;

function builderState(input: EngineInput): Record<BuilderStepId, boolean> {
  return {
    business_name: input.profile.businessName,
    logo: input.profile.logo,
    service: input.services.length > 0,
    client: input.clients.length > 0,
    booking_page: input.profile.bookingLinkLive,
    payment: input.payments.some(isRecorded),
    invoice: input.payments.length > 0,
  };
}

/* ── this week's activity calendar ────────────────────────────────────── */

function weekCalendar(days: Set<string>, today: string) {
  const start = weekStart(today);
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(start, i);
    return { date: d, active: days.has(d), isToday: d === today, future: d > today };
  });
}

/* ── daily missions ───────────────────────────────────────────────────── */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a booking is called in this line of work. */
export function bookingWord(type?: string | null): { one: string; many: string } {
  if (type === "photographer") return { one: "shoot", many: "shoots" };
  if (type === "tutor") return { one: "lesson", many: "lessons" };
  if (type === "personal_trainer") return { one: "session", many: "sessions" };
  if (type === "event_planner") return { one: "event", many: "events" };
  if (type === "repair_tech" || type === "home_service") return { one: "job", many: "jobs" };
  if (type === "freelancer") return { one: "project", many: "projects" };
  return { one: "appointment", many: "appointments" };
}

/**
 * Up to three useful things to do today, most valuable first. Only things
 * Orbit can check were actually done. When nothing useful applies there are
 * no missions - better than busywork.
 */
export function planMissions(input: EngineInput, today: string, builder: BuilderStep[], done: GBooking[]): MissionPlan[] {
  const out: MissionPlan[] = [];
  const words = bookingWord(input.profile.businessType);
  const xp = XP.dailyMission;

  const pending = input.bookings.filter((b) => b.status === "pending" && b.date >= today);
  if (pending.length) out.push({
    key: "answer_requests", type: "answer_requests", icon: "calendar-clock", href: "/bookings", cta: "See requests", xp,
    title: `Answer ${plural(pending.length, "booking request")}`,
    detail: "A quick yes keeps clients from booking somewhere else.",
    subject: { ids: pending.map((b) => b.id) },
  });

  const overdue = input.payments.filter((p) => ["overdue", "pending", "partial"].includes(p.status) && p.date < today);
  if (overdue.length) out.push({
    key: "chase_payment", type: "chase_payment", icon: "wallet", href: "/payments", cta: "Open invoices", xp,
    title: overdue.length === 1 ? "Collect an unpaid invoice" : `Collect ${overdue.length} unpaid invoices`,
    detail: "Send a friendly nudge with a payment link, or record it if they've paid.",
    subject: { ids: overdue.map((p) => p.id) },
  });

  const invoiced = new Set(input.payments.map((p) => p.booking_id).filter(Boolean));
  const unbilled = done.filter((b) => b.date >= addDays(today, -14) && !invoiced.has(b.id));
  if (unbilled.length) out.push({
    key: "invoice_booking", type: "invoice_booking", icon: "receipt", href: "/payments/new", cta: "Create invoice", xp,
    title: `Invoice ${plural(unbilled.length, `recent ${words.one}`)}`,
    detail: "Invoices sent soon after the work get paid faster.",
    subject: { ids: unbilled.map((b) => b.id) },
  });

  const step = builder.find((s) => !s.done);
  if (step) out.push({
    key: `setup_${step.id}`, type: "setup_step", icon: "hammer", href: step.href, cta: "Do it now", xp,
    title: step.label, detail: "One more step towards a fully set-up business.", subject: { step: step.id },
  });

  const lastVisit = new Map<string, string>();
  for (const b of done) if (b.date > (lastVisit.get(b.client_id) ?? "")) lastVisit.set(b.client_id, b.date);
  const upcoming = new Set(input.bookings.filter((b) => b.date >= today && b.status !== "cancelled").map((b) => b.client_id));
  const lapsed = [...lastVisit.entries()].filter(([id, d]) => d < addDays(today, -30) && !upcoming.has(id)).map(([id]) => id);
  if (lapsed.length) out.push({
    key: "reconnect", type: "reconnect", icon: "users", href: "/clients", cta: "See clients", xp,
    title: "Reconnect with your clients",
    detail: `${plural(lapsed.length, "client")} ${lapsed.length === 1 ? "hasn't" : "haven't"} booked in 30 days. A message now could bring them back.`,
    subject: { ids: lapsed.slice(0, 20), at: today },
  });

  const noContact = input.clients.find((c) => !hasContact(c));
  if (noContact) out.push({
    key: "add_contact", type: "add_contact", icon: "user-pen", href: `/clients/${noContact.id}/edit`, cta: "Add contact", xp,
    title: `Add a way to reach ${noContact.name.split(" ")[0]}`,
    detail: "A phone number or @username lets you message them in one tap.",
    subject: { ids: [noContact.id] },
  });

  return out.slice(0, 3);
}

/** Has the mission really been done? Checked against the records, never ticked by hand. */
export function missionDone(m: Pick<MissionPlan, "type" | "subject">, input: EngineInput): boolean {
  const ids = new Set(m.subject.ids ?? []);
  switch (m.type) {
    case "answer_requests":
      return ids.size > 0 && input.bookings.filter((b) => ids.has(b.id)).every((b) => b.status !== "pending");
    case "chase_payment":
      return input.payments.some((p) => ids.has(p.id) && isRecorded(p));
    case "invoice_booking":
      return input.payments.some((p) => !!p.booking_id && ids.has(p.booking_id));
    case "setup_step":
      return !!m.subject.step && builderState(input)[m.subject.step];
    case "reconnect": {
      const since = m.subject.at ?? "9999";
      return input.bookings.some((b) => ids.has(b.client_id) && b.created_at.slice(0, 10) >= since)
        || input.clients.some((c) => ids.has(c.id) && (c.last_contacted ?? "").slice(0, 10) >= since)
        || input.reminders.some((r) => !!r.client_id && ids.has(r.client_id) && r.is_done && r.due_date.slice(0, 10) >= since);
    }
    case "add_contact":
      return input.clients.some((c) => ids.has(c.id) && hasContact(c));
  }
}

/* ── weekly challenges ────────────────────────────────────────────────── */

const APPOINTMENT_TRADES = ["hair_stylist", "barber", "braider", "lash_brow", "nail_tech", "makeup_artist", "personal_trainer", "tutor"];

/** Three achievable goals for the week, a little above the owner's usual week and worded for their trade. */
export function planChallenge(input: EngineInput, week: string, done: GBooking[], recorded: GPayment[], tz: string): ChallengePlan {
  const words = bookingWord(input.profile.businessType);
  const usual = (dates: string[]) => dates.filter((d) => d >= addDays(week, -28) && d < week).length / 4;
  const aim = (avg: number, min: number, max: number) => Math.min(max, Math.max(min, Math.ceil(avg * 1.2)));

  const bookingAim = aim(usual(done.map((b) => b.date)), 2, 15);
  const paymentAim = aim(usual(recorded.map((p) => paidOn(p, tz))), 1, 15);
  const clientAim = aim(usual(input.clients.map((c) => ymdInZone(c.created_at, tz))), 2, 10);
  const invoiceAim = aim(usual(input.payments.map((p) => ymdInZone(p.created_at, tz))), 1, 15);
  const openFollowUps = input.reminders.filter((r) => !r.is_done).length;
  const followAim = Math.min(3, Math.max(1, openFollowUps));

  const t = {
    bookings: { metric: "bookings" as const, label: `Complete ${bookingAim} ${bookingAim === 1 ? words.one : words.many}`, target: bookingAim, href: "/bookings" },
    payments: { metric: "payments" as const, label: `Record ${plural(paymentAim, "payment")}`, target: paymentAim, href: "/payments" },
    clients: { metric: "clients" as const, label: `Add ${plural(clientAim, "new client")}`, target: clientAim, href: "/clients/new" },
    invoices: { metric: "invoices" as const, label: `Send ${plural(invoiceAim, "invoice")}`, target: invoiceAim, href: "/payments/new" },
    followups: { metric: "followups" as const, label: `Complete ${plural(followAim, "follow-up")}`, target: followAim, href: "/reminders" },
  };
  const appointments = APPOINTMENT_TRADES.includes(input.profile.businessType ?? "");

  if (openFollowUps > 0) return { key: `keep-close:${week}`, title: "Keep your clients close", theme: "followups", tasks: [t.followups, appointments ? t.bookings : t.invoices, t.payments] };
  if (appointments) return { key: `grow:${week}`, title: "Grow your business", theme: "bookings", tasks: [t.bookings, t.clients, t.payments] };
  return { key: `get-paid:${week}`, title: "Get paid on time", theme: "payments", tasks: [t.invoices, t.payments, t.clients] };
}

export function challengeProgress(plan: ChallengePlan, week: string, input: EngineInput, done: GBooking[], recorded: GPayment[], tz: string): ChallengeTask[] {
  const end = addDays(week, 6);
  const inWeek = (d: string) => d >= week && d <= end;
  const count: Record<TaskMetric, number> = {
    bookings: done.filter((b) => inWeek(b.date)).length,
    payments: recorded.filter((p) => inWeek(paidOn(p, tz))).length,
    clients: input.clients.filter((c) => inWeek(ymdInZone(c.created_at, tz))).length,
    invoices: input.payments.filter((p) => inWeek(ymdInZone(p.created_at, tz))).length,
    followups: input.reminders.filter((r) => r.is_done && inWeek(r.due_date.slice(0, 10))).length,
  };
  return plan.tasks.map((t) => ({ ...t, current: Math.min(t.target, count[t.metric]) }));
}

/* ── business health ──────────────────────────────────────────────────── */

/**
 * Five areas, 20 points each, scored on habits the owner controls - never
 * on revenue or how many clients they have. An area with nothing to judge
 * yet is left out and the total scaled, so a new or small business isn't
 * marked down for being small.
 */
function health(input: EngineInput, today: string, stats: Stats, builder: BuilderStep[]): Health {
  const dims: HealthDimension[] = [];
  const { clients, bookings, payments, reminders } = input;

  const missing = clients.filter((c) => !hasContact(c)).length;
  dims.push({ id: "clients", label: "Client management", score: clients.length ? Math.round(20 * (1 - missing / clients.length)) : null, max: 20, href: "/clients",
    tip: missing ? `${plural(missing, "client")} ${missing === 1 ? "has" : "have"} no phone, email or @username.` : null });

  const stale = bookings.filter((b) => b.status === "pending" && Date.parse(b.created_at) < Date.parse(`${today}T00:00:00Z`) - DAY).length;
  dims.push({ id: "bookings", label: "Booking management", score: bookings.length || input.profile.bookingLinkLive ? Math.max(0, 20 - stale * 5) : null, max: 20, href: "/bookings",
    tip: stale ? `${plural(stale, "booking request")} waited over a day for an answer.` : null });

  const late = payments.filter((p) => ["overdue", "pending", "partial"].includes(p.status) && p.date < today).length;
  dims.push({ id: "payments", label: "Payment tracking", score: payments.length ? Math.max(0, 20 - late * 4) : null, max: 20, href: "/payments",
    tip: late ? `${plural(late, "invoice")} ${late === 1 ? "is" : "are"} past due.` : null });

  const waiting = reminders.filter((r) => !r.is_done && r.due_date.slice(0, 10) < today).length + clients.filter((c) => c.status === "follow_up").length;
  dims.push({ id: "followups", label: "Client follow-up", score: clients.length ? Math.max(0, 20 - waiting * 3) : null, max: 20, href: "/reminders",
    tip: waiting ? `${plural(waiting, "client")} ${waiting === 1 ? "is" : "are"} waiting for a follow-up.` : null });

  const todo = builder.filter((s) => !s.done);
  dims.push({ id: "organisation", label: "Business organisation", score: Math.round(20 * (stats.setupDone / builder.length)), max: 20, href: todo[0]?.href ?? "/profile",
    tip: todo.length ? `${todo[0].label}.` : null });

  const scored = dims.filter((d) => d.score !== null);
  const score = Math.round((scored.reduce((s, d) => s + (d.score ?? 0), 0) / (scored.length * 20)) * 100);
  const label = score >= 85 ? "Your business is in great shape!" : score >= 65 ? "Your business is in good shape!" : score >= 40 ? "A good start - a few things to tidy up" : "Let's get your business organised";
  return {
    score, label, dimensions: dims,
    doingWell: scored.filter((d) => (d.score ?? 0) >= 16).map((d) => d.label),
    improve: scored.filter((d) => d.tip).sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).map((d) => ({ text: d.tip!, href: d.href })),
  };
}

/* ── monthly recap (records only, never estimated) ────────────────────── */

function recapFor(month: string, input: EngineInput, done: GBooking[], recorded: GPayment[], tz: string): RecapBase | null {
  const inMonth = (d: string) => d.startsWith(month);
  const mb = done.filter((b) => inMonth(b.date));
  const mp = recorded.filter((p) => inMonth(paidOn(p, tz)));
  const newClients = input.clients.filter((c) => inMonth(ymdInZone(c.created_at, tz))).length;
  const invoices = input.payments.filter((p) => inMonth(ymdInZone(p.created_at, tz))).length;
  if (!mb.length && !mp.length && !newClients && !invoices) return null;

  const before = new Set(done.filter((b) => b.date < `${month}-01`).map((b) => b.client_id));
  const top = <T,>(xs: T[]) => {
    const c = new Map<T, number>();
    for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const busiest = top(mb.map((b) => new Date(`${b.date}T12:00:00Z`).getUTCDay()));
  return {
    month,
    label: MONTHS[Number(month.slice(5, 7)) - 1],
    revenue: mp.reduce((s, p) => s + received(p), 0),
    payments: mp.length,
    bookings: mb.length,
    newClients,
    returningClients: new Set(mb.filter((b) => before.has(b.client_id)).map((b) => b.client_id)).size,
    invoices,
    topService: top(mb.flatMap((b) => b.title.split(" + ").map((s) => s.trim()).filter(Boolean))),
    busiestDay: busiest === null ? null : WEEKDAYS[busiest],
  };
}

/** The month a recap is due for on a given day: last month. */
export function recapMonth(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
