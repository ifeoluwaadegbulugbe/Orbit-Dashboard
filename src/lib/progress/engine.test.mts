// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshot, levelFor, dayStreak, weekStreak, missionDone, recapMonth, type EngineInput } from "./engine.ts";

const NOW = new Date("2026-11-12T10:00:00Z"); // Thursday, Lagos
const base = (over: Partial<EngineInput> = {}): EngineInput => ({
  clients: [], bookings: [], payments: [], reminders: [], services: [],
  profile: { businessName: false, logo: false, bookingLinkLive: false, businessType: "lash_brow" },
  activeDays: [], timeZone: "Africa/Lagos", now: NOW, ...over,
});
const client = (id: string, created: string, extra = {}) => ({ id, name: `Ada ${id}`, phone: "0803", created_at: `${created}T09:00:00Z`, ...extra });
const booking = (id: string, cid: string, date: string, status = "confirmed", title = "Classic lashes") => ({ id, client_id: cid, title, date, status, created_at: `${date}T08:00:00Z` });
const payment = (id: string, date: string, status = "paid", amount = 10000, extra = {}) => ({ id, client_id: "c1", amount, status, date, created_at: `${date}T08:00:00Z`, ...extra });

test("levels follow the brief's thresholds", () => {
  assert.equal(levelFor(0).name, "Starter");
  assert.equal(levelFor(199).level, 1);
  assert.equal(levelFor(200).name, "Growing Business");
  const l = levelFor(750);
  assert.deepEqual([l.level, l.name, l.toNext, l.pct], [3, "Business Builder", 250, 50]);
  assert.equal(levelFor(5000).next, null);
});

test("streaks forgive up to two quiet days, and today never breaks them", () => {
  const today = "2026-11-12";
  assert.equal(dayStreak(new Set(["2026-11-11", "2026-11-10", "2026-11-09"]), today), 3);
  assert.equal(dayStreak(new Set(["2026-11-11", "2026-11-08"]), today), 2, "two quiet days in between are fine");
  assert.equal(dayStreak(new Set(["2026-11-11", "2026-11-07"]), today), 1, "three quiet days end it");
  assert.equal(weekStreak(new Set(["2026-11-03", "2026-10-28", "2026-10-21"]), today), 3, "this week not over yet");
});

test("business builder covers all seven setup steps from real data", () => {
  const s = snapshot(base({
    profile: { businessName: true, logo: true, bookingLinkLive: false },
    services: [{ name: "Classic lashes", price: "₦15,000" }],
    clients: [client("c1", "2026-10-01")],
    payments: [payment("p1", "2026-10-05", "pending")],
  }));
  assert.deepEqual(s.builder.filter((x) => x.done).map((x) => x.id), ["business_name", "logo", "service", "client", "invoice"]);
  assert.equal(s.setupPct, 71);
});

test("achievements: cancelled bookings and failed payments never count", () => {
  const s = snapshot(base({
    clients: [client("c1", "2026-10-01")],
    bookings: [booking("b1", "c1", "2026-10-10", "cancelled"), booking("b2", "c1", "2026-11-20")],
    payments: [payment("p1", "2026-10-05", "failed"), payment("p2", "2026-10-06", "refunded")],
  }));
  assert.equal(s.stats.bookingsDone, 0);
  assert.equal(s.stats.paymentsRecorded, 0);
  assert.equal(s.achievements.find((a) => a.def.id === "first_steps")!.met, true);
  assert.equal(s.achievements.find((a) => a.def.id === "first_booking")!.met, false);
});

test("Money Moves counts money actually received", () => {
  const s = snapshot(base({ payments: [payment("p1", "2026-10-05", "paid", 60000), payment("p2", "2026-10-06", "partial", 80000, { paid_amount: 40000 }), payment("p3", "2026-10-07", "pending", 50000)] }));
  assert.equal(s.stats.revenue, 100000);
  assert.equal(s.achievements.find((a) => a.def.id === "money_moves")!.met, true);
});

test("missions: up to three, most useful first, and verified from records", () => {
  const input = base({
    profile: { businessName: true, logo: true, bookingLinkLive: true },
    services: [{ name: "x", price: "1" }],
    clients: [client("c1", "2026-09-01"), client("c2", "2026-09-01", { phone: "", email: null })],
    bookings: [booking("b1", "c1", "2026-11-20", "pending"), booking("b2", "c1", "2026-11-05")],
    payments: [payment("p1", "2026-10-01", "overdue")],
  });
  const s = snapshot(input);
  assert.deepEqual(s.missions.map((m) => m.type), ["answer_requests", "chase_payment", "invoice_booking"]);
  const answer = s.missions[0];
  assert.equal(missionDone(answer, input), false);
  input.bookings[0].status = "confirmed";
  assert.equal(missionDone(answer, input), true, "done once the request is answered");
  assert.equal(missionDone(s.missions[1], input), false);
  input.payments[0].status = "paid";
  assert.equal(missionDone(s.missions[1], input), true);
});

test("no busywork: a fully tidy business gets no missions", () => {
  const s = snapshot(base({
    profile: { businessName: true, logo: true, bookingLinkLive: true },
    services: [{ name: "x", price: "1" }],
    clients: [client("c1", "2026-11-01")],
    bookings: [booking("b1", "c1", "2026-11-10")],
    payments: [payment("p1", "2026-11-10", "paid", 5000, { booking_id: "b1" })],
  }));
  assert.deepEqual(s.missions, []);
});

test("weekly challenge is worded for the trade and tracks the week", () => {
  const input = base({ profile: { businessName: true, logo: false, bookingLinkLive: true, businessType: "photographer" }, bookings: [booking("b1", "c1", "2026-11-10"), booking("b2", "c1", "2026-11-11")], payments: [payment("p1", "2026-11-10")] });
  const s = snapshot(input);
  const plan = s.planChallenge("2026-11-09");
  assert.equal(plan.title, "Get paid on time");
  const lash = snapshot(base({ bookings: input.bookings }));
  const lashPlan = lash.planChallenge("2026-11-09");
  assert.match(lashPlan.tasks[0].label, /appointments/);
  assert.equal(lash.challengeProgress(lashPlan, "2026-11-09")[0].current, 2);
});

test("health never marks a small business down for being small", () => {
  const empty = snapshot(base({ profile: { businessName: true, logo: true, bookingLinkLive: true }, services: [{ name: "x", price: "1" }] }));
  assert.ok(empty.health.score >= 70, `tidy new business scores well (${empty.health.score})`);
  const messy = snapshot(base({
    profile: { businessName: true, logo: true, bookingLinkLive: true },
    clients: [client("c1", "2026-09-01", { phone: "", email: null, status: "follow_up" })],
    payments: [payment("p1", "2026-10-01", "overdue")],
  }));
  assert.ok(messy.health.score < empty.health.score);
  assert.ok(messy.health.improve.length >= 2);
  assert.ok(messy.health.improve.every((i) => i.href.startsWith("/")), "every suggestion leads somewhere");
});

test("recap uses only real records, and nothing for an empty month", () => {
  const s = snapshot(base({
    clients: [client("c1", "2026-09-01"), client("c2", "2026-10-03")],
    bookings: [booking("b0", "c1", "2026-09-10"), booking("b1", "c1", "2026-10-03", "completed", "Lash refill"), booking("b2", "c2", "2026-10-10", "completed", "Lash refill + Brows")],
    payments: [payment("p1", "2026-10-03", "paid", 15000), payment("p2", "2026-10-10", "paid", 20000)],
  }));
  const r = s.recap("2026-10")!;
  assert.deepEqual([r.label, r.revenue, r.bookings, r.newClients, r.returningClients, r.invoices, r.topService, r.busiestDay], ["October", 35000, 2, 1, 1, 2, "Lash refill", "Saturday"]);
  assert.equal(s.recap("2026-06"), null);
  assert.equal(recapMonth("2026-01-04"), "2025-12");
});
