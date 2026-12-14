/**
 * Server side of Orbit's gamification. syncProgress() reads the owner's real
 * records, works out what they've earned (engine.ts), stores it and awards
 * XP through gami_award() - which ignores an event it has seen before, so
 * running this twice, or from two tabs at once, never pays out twice.
 *
 * Called on GET /api/progress and nightly for everyone (/api/cron/progress).
 */

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "@/lib/supabase/all-rows";
import { notify } from "@/lib/notifications/server";
import {
  snapshot, levelFor, missionDone, weekStart, addDays, recapMonth,
  type EngineInput, type MissionPlan, type ChallengeTask,
} from "./engine";
import { ACHIEVEMENTS, REWARDS, XP, STREAK_MILESTONES, CATEGORY_LABEL, LEVELS } from "./config";

type DB = SupabaseClient;

interface ProfileRow {
  id: string; business_name: string | null; avatar_url: string | null; business_type: string | null; timezone: string | null;
  booking_link: { slug?: string; services?: { name: string; price: string }[]; theme?: string; badges?: string[] } | null;
}
interface GProfileRow {
  user_id: string; total_xp: number; current_level: number; current_streak: number; longest_streak: number;
  builder_dismissed: boolean; celebrated_level: number; initialised_at: string | null; business_health_score: number | null;
}
interface MissionRow { id: string; day: string; mission_key: string; mission_type: MissionPlan["type"]; title: string; description: string | null; icon: string | null; href: string | null; cta: string | null; xp_reward: number; subject: MissionPlan["subject"]; status: string; completed_at: string | null }
interface ChallengeRow { id: string; start_date: string; end_date: string; challenge_key: string; title: string; category: string | null; tasks: ChallengeTask[]; xp_reward: number; status: string; completed_at: string | null }

async function award(db: DB, userId: string, event: string, type: string, xp: number, desc: string, day: string | null): Promise<boolean> {
  const { data, error } = await db.rpc("gami_award", { p_user: userId, p_event: event, p_type: type, p_xp: xp, p_desc: desc, p_day: day });
  if (error) console.warn("[progress] award failed:", event, error.message);
  return data === true;
}

export async function loadInput(db: DB, userId: string, now = new Date()): Promise<{ input: EngineInput; profile: ProfileRow } | null> {
  const [{ data: profile }, clients, bookings, payments, reminders, days] = await Promise.all([
    db.from("profiles").select("id, business_name, avatar_url, business_type, timezone, booking_link").eq("id", userId).maybeSingle(),
    allRows(() => db.from("clients").select("id, name, phone, email, instagram, tiktok, status, last_contacted, created_at").eq("user_id", userId).order("id")),
    allRows(() => db.from("bookings").select("id, client_id, title, date, status, created_at").eq("user_id", userId).order("id")),
    allRows(() => db.from("payments").select("id, client_id, booking_id, amount, paid_amount, status, date, created_at, payment_completed_at").eq("user_id", userId).order("id")),
    allRows(() => db.from("reminders").select("id, client_id, is_done, due_date, created_at").eq("user_id", userId).order("id")),
    allRows(() => db.from("business_streak_history").select("activity_date").eq("user_id", userId).order("activity_date")),
  ]);
  if (!profile) return null;
  const p = profile as ProfileRow;
  // instagram/tiktok columns arrived in migration 028; older rows just lack them.
  const input: EngineInput = {
    clients: (clients.data ?? []) as EngineInput["clients"],
    bookings: (bookings.data ?? []) as EngineInput["bookings"],
    payments: (payments.data ?? []) as EngineInput["payments"],
    reminders: (reminders.data ?? []) as EngineInput["reminders"],
    services: Array.isArray(p.booking_link?.services) ? p.booking_link!.services! : [],
    profile: { businessName: !!p.business_name?.trim(), logo: !!p.avatar_url, bookingLinkLive: !!p.booking_link?.slug, businessType: p.business_type },
    activeDays: ((days.data ?? []) as { activity_date: string }[]).map((d) => d.activity_date),
    timeZone: p.timezone,
    now,
  };
  return { input, profile: p };
}

/** Bring the owner's progress up to date and return everything the UI shows. */
export async function syncProgress(db: DB, userId: string, now = new Date()) {
  let loaded = await loadInput(db, userId, now);
  if (!loaded) return null;
  let snap = snapshot(loaded.input);
  const { today } = snap;

  const { data: gp0 } = await db.from("gamification_profiles").select("*").eq("user_id", userId).maybeSingle();
  const firstSync = !gp0?.initialised_at;
  const before = (gp0 as GProfileRow | null) ?? null;

  // 1. Bookings that happened (confirmed, day passed) - no save happens at that moment, so award here.
  const { data: bookedKeys } = await db.from("xp_transactions").select("source_event_id").eq("user_id", userId).eq("activity_type", "booking_completed");
  const have = new Set(((bookedKeys ?? []) as { source_event_id: string }[]).map((r) => r.source_event_id));
  for (const b of loaded.input.bookings) {
    if (b.status === "confirmed" && b.date < today && !have.has(`booking.completed:${b.id}`)) {
      await award(db, userId, `booking.completed:${b.id}`, "booking_completed", XP.bookingCompleted, `${b.title} completed`, b.date);
    }
  }

  // Awards add activity days; re-read so streaks include them.
  loaded = (await loadInput(db, userId, now))!;
  snap = snapshot(loaded.input);

  // 2. Achievements (and the rewards they unlock).
  const { data: achRows } = await db.from("user_achievements").select("achievement_id, is_unlocked, unlocked_at, seen_at").eq("user_id", userId);
  const unlocked = new Map(((achRows ?? []) as { achievement_id: string; is_unlocked: boolean; unlocked_at: string | null; seen_at: string | null }[]).map((r) => [r.achievement_id, r]));
  const newlyUnlocked: string[] = [];
  for (const a of snap.achievements) {
    const row = unlocked.get(a.def.id);
    if (a.met && !row?.is_unlocked) {
      const stamp = now.toISOString();
      const { error } = await db.from("user_achievements").upsert({
        user_id: userId, achievement_id: a.def.id, progress: a.current, is_unlocked: true, unlocked_at: stamp,
        seen_at: firstSync ? stamp : null, // history already earned arrives quietly
      });
      if (!error) {
        await award(db, userId, `achievement:${a.def.id}`, "achievement", a.def.xp, `Achievement: ${a.def.name}`, null);
        if (!firstSync) newlyUnlocked.push(a.def.id);
      }
    } else if (!a.met && (row ? true : a.current > 0)) {
      await db.from("user_achievements").upsert({ user_id: userId, achievement_id: a.def.id, progress: a.current, is_unlocked: false });
    }
  }
  const unlockedIds = new Set([...[...unlocked.values()].filter((r) => r.is_unlocked).map((r) => r.achievement_id), ...snap.achievements.filter((a) => a.met).map((a) => a.def.id)]);
  for (const r of REWARDS) {
    if (unlockedIds.has(r.unlockedBy)) {
      await db.from("user_rewards").upsert({ user_id: userId, reward_identifier: r.id, reward_type: r.kind, status: "unlocked" }, { onConflict: "user_id,reward_identifier", ignoreDuplicates: true });
    }
  }
  for (const id of newlyUnlocked) {
    const def = ACHIEVEMENTS.find((a) => a.id === id)!;
    await notify(db, { userId, type: "achievement_unlocked", title: `Achievement unlocked: ${def.name}`, body: `${def.why} +${def.xp} XP`, actionUrl: "/progress#achievements", metadata: { achievement: id } });
  }

  // 3. Daily missions: plan today's once, then verify against the records.
  await db.from("user_missions").update({ status: "expired" }).eq("user_id", userId).eq("status", "active").lt("day", today);
  let { data: missionRows } = await db.from("user_missions").select("*").eq("user_id", userId).eq("day", today);
  if (!missionRows?.length && snap.missions.length) {
    await db.from("user_missions").upsert(snap.missions.map((m) => ({
      user_id: userId, day: today, mission_key: m.key, mission_type: m.type, title: m.title, description: m.detail,
      icon: m.icon, href: m.href, cta: m.cta, xp_reward: m.xp, subject: m.subject, status: "active",
    })), { onConflict: "user_id,day,mission_key", ignoreDuplicates: true });
    ({ data: missionRows } = await db.from("user_missions").select("*").eq("user_id", userId).eq("day", today));
  }
  for (const m of (missionRows ?? []) as MissionRow[]) {
    if (m.status === "active" && missionDone({ type: m.mission_type, subject: m.subject }, loaded.input)) {
      const { data: claimed } = await db.from("user_missions").update({ status: "completed", completed_at: now.toISOString() }).eq("id", m.id).eq("status", "active").select("id");
      if (claimed?.length) await award(db, userId, `mission:${today}:${m.mission_key}`, "mission_completed", m.xp_reward, `Mission: ${m.title}`, today);
    }
  }

  // 4. Weekly challenge: one per week, planned on first sight, scored from the records.
  const week = weekStart(today);
  const { data: openPast } = await db.from("user_challenges").select("*").eq("user_id", userId).eq("status", "active").lt("start_date", week);
  for (const c of (openPast ?? []) as ChallengeRow[]) {
    const tasks = snap.challengeProgress({ key: c.challenge_key, title: c.title, theme: c.category ?? "", tasks: c.tasks }, c.start_date);
    const complete = tasks.every((t) => t.current >= t.target);
    await db.from("user_challenges").update({ tasks, status: complete ? "completed" : "expired", completed_at: complete ? now.toISOString() : null }).eq("id", c.id);
    if (complete) await award(db, userId, `challenge:${c.start_date}`, "challenge_completed", c.xp_reward, `Challenge: ${c.title}`, null);
  }
  let { data: current } = await db.from("user_challenges").select("*").eq("user_id", userId).eq("start_date", week).maybeSingle();
  if (!current) {
    const plan = snap.planChallenge(week);
    await db.from("user_challenges").upsert({
      user_id: userId, start_date: week, end_date: addDays(week, 6), challenge_key: plan.key, title: plan.title, category: plan.theme,
      tasks: plan.tasks.map((t) => ({ ...t, current: 0 })), xp_reward: XP.weeklyChallenge, status: "active",
    }, { onConflict: "user_id,start_date", ignoreDuplicates: true });
    ({ data: current } = await db.from("user_challenges").select("*").eq("user_id", userId).eq("start_date", week).maybeSingle());
  }
  if (current) {
    const c = current as ChallengeRow;
    const tasks = snap.challengeProgress({ key: c.challenge_key, title: c.title, theme: c.category ?? "", tasks: c.tasks }, week);
    const complete = tasks.every((t) => t.current >= t.target);
    if (c.status === "active" && complete) {
      const { data: claimed } = await db.from("user_challenges").update({ tasks, status: "completed", completed_at: now.toISOString() }).eq("id", c.id).eq("status", "active").select("id");
      if (claimed?.length) {
        await award(db, userId, `challenge:${week}`, "challenge_completed", c.xp_reward, `Challenge: ${c.title}`, today);
        if (!firstSync) await notify(db, { userId, type: "challenge_completed", title: `Challenge complete: ${c.title}`, body: `+${c.xp_reward} XP. Great week!`, actionUrl: "/progress#challenges" });
      }
    } else if (c.status === "active") {
      await db.from("user_challenges").update({ tasks }).eq("id", c.id);
    }
  }

  // 5. Streak, level, health.
  const { data: gp } = await db.from("gamification_profiles").select("*").eq("user_id", userId).maybeSingle();
  const g = (gp as GProfileRow | null) ?? { total_xp: 0, current_level: 1, longest_streak: 0, celebrated_level: 1, builder_dismissed: false } as GProfileRow;
  const streak = snap.stats.streakDays;
  const prevStreak = before?.current_streak ?? 0;
  const lvl = levelFor(g.total_xp ?? 0);
  await db.from("gamification_profiles").upsert({
    user_id: userId,
    total_xp: g.total_xp ?? 0,
    current_level: lvl.level,
    current_streak: streak,
    longest_streak: Math.max(g.longest_streak ?? 0, streak),
    business_health_score: snap.health.score,
    celebrated_level: firstSync ? lvl.level : g.celebrated_level ?? 1,
    initialised_at: gp0?.initialised_at ?? now.toISOString(),
    updated_at: now.toISOString(),
  });
  if (!firstSync) {
    const crossed = STREAK_MILESTONES.filter((m) => prevStreak < m && streak >= m).pop();
    if (crossed) await notify(db, { userId, type: "streak_milestone", title: `${crossed}-day streak!`, body: "You've been running your business consistently. Keep it up.", actionUrl: "/progress" });
    if (before && lvl.level > (before.current_level ?? 1)) {
      await notify(db, { userId, type: "level_up", title: `Level ${lvl.level}: ${lvl.name}`, body: "You levelled up by running your business well.", actionUrl: "/progress" });
    }
  }
  await db.from("business_health_history").upsert({ user_id: userId, recorded_on: today, score: snap.health.score, score_breakdown: snap.health.dimensions });

  // 6. Monthly recap, from the 1st, built from records only.
  const month = recapMonth(today);
  const { data: haveRecap } = await db.from("monthly_business_recaps").select("month").eq("user_id", userId).eq("month", month).maybeSingle();
  if (!haveRecap) {
    const base = snap.recap(month);
    if (base) {
      const prevMonth = recapMonth(`${month}-15`);
      const prev = snap.recap(prevMonth);
      const from = `${month}-01`, to = `${addDays(`${month}-28`, 4).slice(0, 7)}-01`;
      const [{ data: xpRows }, { data: achMonth }, { data: healthRows }] = await Promise.all([
        db.from("xp_transactions").select("xp_amount").eq("user_id", userId).gte("created_at", from).lt("created_at", to),
        db.from("user_achievements").select("achievement_id").eq("user_id", userId).eq("is_unlocked", true).gte("unlocked_at", from).lt("unlocked_at", to),
        db.from("business_health_history").select("recorded_on, score").eq("user_id", userId).gte("recorded_on", from).lt("recorded_on", to).order("recorded_on"),
      ]);
      const h = (healthRows ?? []) as { score: number }[];
      await db.from("monthly_business_recaps").upsert({
        user_id: userId, month,
        recap_data: {
          ...base,
          xpEarned: ((xpRows ?? []) as { xp_amount: number }[]).reduce((s, r) => s + r.xp_amount, 0),
          achievements: ((achMonth ?? []) as { achievement_id: string }[]).map((a) => ACHIEVEMENTS.find((d) => d.id === a.achievement_id)?.name).filter(Boolean),
          healthChange: h.length >= 2 ? h[h.length - 1].score - h[0].score : null,
          previous: prev ? { bookings: prev.bookings, revenue: prev.revenue, newClients: prev.newClients } : null,
        },
      }, { onConflict: "user_id,month", ignoreDuplicates: true });
      if (!firstSync) await notify(db, { userId, type: "recap_ready", title: `Your ${base.label} recap is ready`, body: "See how your month went - and share it if you like.", actionUrl: "/progress#recap" });
    }
  }

  return view(db, userId, snap, lvl);
}

/** Everything the progress UI needs, in one response. */
async function view(db: DB, userId: string, snap: ReturnType<typeof snapshot>, _lvl: ReturnType<typeof levelFor>) {
  const today = snap.today;
  const [{ data: gp }, { data: ach }, { data: missions }, { data: challenges }, { data: rewards }, { data: recaps }, { data: history }, { data: healthPrev }] = await Promise.all([
    db.from("gamification_profiles").select("*").eq("user_id", userId).maybeSingle(),
    db.from("user_achievements").select("achievement_id, progress, is_unlocked, unlocked_at, seen_at").eq("user_id", userId),
    db.from("user_missions").select("*").eq("user_id", userId).eq("day", today).order("created_at"),
    db.from("user_challenges").select("*").eq("user_id", userId).order("start_date", { ascending: false }).limit(8),
    db.from("user_rewards").select("reward_identifier, status, unlocked_at, claimed_at").eq("user_id", userId),
    db.from("monthly_business_recaps").select("month, recap_data, seen_at, shared_at, generated_at").eq("user_id", userId).order("month", { ascending: false }).limit(6),
    db.from("xp_transactions").select("xp_amount, activity_type, description, created_at").eq("user_id", userId).gt("xp_amount", 0).order("created_at", { ascending: false }).limit(20),
    db.from("business_health_history").select("score, recorded_on").eq("user_id", userId).lt("recorded_on", addDays(today, -6)).order("recorded_on", { ascending: false }).limit(1),
  ]);
  const g = gp as GProfileRow | null;
  const xp = g?.total_xp ?? 0;
  const level = levelFor(xp);
  const achRows = new Map(((ach ?? []) as { achievement_id: string; is_unlocked: boolean; unlocked_at: string | null; seen_at: string | null }[]).map((r) => [r.achievement_id, r]));
  const weekAgo = Date.now() - 7 * 86_400_000;
  const achievements = snap.achievements.map((a) => {
    const row = achRows.get(a.def.id);
    const isUnlocked = !!row?.is_unlocked;
    return {
      id: a.def.id, name: a.def.name, description: a.def.description, why: a.def.why, category: a.def.category, categoryLabel: CATEGORY_LABEL[a.def.category],
      icon: a.def.icon, accent: a.def.accent, xp: a.def.xp, target: a.def.target,
      current: isUnlocked ? a.def.target : a.current, pct: isUnlocked ? 100 : a.pct,
      // "New" only for things earned since tracking began - history counted on day one is
      // marked seen at the moment it unlocks (seen_at === unlocked_at), so it isn't "new".
      state: isUnlocked ? (row!.unlocked_at && Date.parse(row!.unlocked_at) > weekAgo && row!.seen_at !== row!.unlocked_at ? "recent" : "unlocked") : a.current > 0 ? "in_progress" : "locked",
      unlockedAt: row?.unlocked_at ?? null,
      seen: !!row?.seen_at,
    };
  });
  const recentXp = ((history ?? []) as { xp_amount: number; created_at: string }[]);
  const xpToday = recentXp.filter((r) => r.created_at.slice(0, 10) >= today).reduce((s, r) => s + r.xp_amount, 0);
  const rewardRows = new Map(((rewards ?? []) as { reward_identifier: string; status: string; unlocked_at: string; claimed_at: string | null }[]).map((r) => [r.reward_identifier, r]));

  return {
    today,
    level: { ...level, levels: LEVELS.map((l) => ({ level: l.level, name: l.name, xp: l.xp })) },
    xpToday,
    stats: snap.stats,
    celebrateLevel: g && level.level > (g.celebrated_level ?? 1) ? level : null,
    builder: { steps: snap.builder, pct: snap.setupPct, done: snap.builder.every((s) => s.done), dismissed: !!g?.builder_dismissed },
    missions: ((missions ?? []) as MissionRow[]).map((m) => ({ id: m.id, key: m.mission_key, title: m.title, description: m.description, icon: m.icon, href: m.href, cta: m.cta, xp: m.xp_reward, status: m.status })),
    challenge: ((challenges ?? []) as ChallengeRow[]).find((c) => c.start_date === weekStart(today)) ?? null,
    pastChallenges: ((challenges ?? []) as ChallengeRow[]).filter((c) => c.start_date !== weekStart(today)),
    streak: { current: g?.current_streak ?? snap.stats.streakDays, longest: g?.longest_streak ?? 0, weeks: snap.stats.weekStreak, week: snap.week, milestones: STREAK_MILESTONES },
    health: { ...snap.health, previous: ((healthPrev ?? []) as { score: number }[])[0]?.score ?? null },
    achievements,
    rewards: REWARDS.map((r) => {
      const row = rewardRows.get(r.id);
      const by = ACHIEVEMENTS.find((a) => a.id === r.unlockedBy)!;
      const a = achievements.find((x) => x.id === r.unlockedBy);
      const current = Math.min(a?.current ?? 0, a?.target ?? 1), target = a?.target ?? 1;
      return {
        id: r.id, name: r.name, description: r.description, kind: r.kind, swatch: r.theme?.swatch ?? null,
        requirement: by.description, status: row?.status ?? "locked", claimedAt: row?.claimed_at ?? null,
        progress: { current, target, pct: Math.round((current / target) * 100) },
      };
    }),
    recaps: ((recaps ?? []) as { month: string; recap_data: Record<string, unknown>; seen_at: string | null; shared_at: string | null }[]),
    history: recentXp.map((r) => ({ ...(r as { xp_amount: number; activity_type: string; description: string | null; created_at: string }) })),
  };
}
export type ProgressView = NonNullable<Awaited<ReturnType<typeof syncProgress>>>;
