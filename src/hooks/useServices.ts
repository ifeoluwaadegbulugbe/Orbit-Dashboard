"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase/client";
import { useAuthStore } from "@/stores/authStore";
import type { Service } from "@/types";
import { track } from "@/lib/analytics/browser";

/**
 * Services live in profiles.booking_link.services (jsonb). Same source the
 * public /book/<slug> page reads, so anywhere the owner edits the list, the
 * booking page stays in sync.
 *
 * Each service can carry an optional image_url and description. Services saved
 * before those fields existed simply don't have them; they are read back as
 * null so every consumer can rely on the same shape.
 *
 * Falls back gracefully if the booking_link column doesn't exist yet -
 * useful while the DB migration is still pending.
 */

const KEY = "services";

interface BookingLinkConfig {
  slug?: string;
  intro?: string;
  services?: Service[];
  availability?: string;
}

/** Fills in the optional fields without dropping anything else on the service. */
function normalizeService(s: Service): Service {
  return {
    ...s,
    image_url: s.image_url || null,
    description: s.description?.trim() || null,
  };
}

export function useServices() {
  const userId = useAuthStore((s) => s.user?.id);

  return useQuery<Service[]>({
    queryKey: [KEY, userId],
    enabled: !!userId,
    queryFn: async () => {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("profiles")
        .select("booking_link")
        .eq("id", userId!)
        .maybeSingle();
      if (error) {
        // booking_link column may not exist yet - degrade to empty list.
        if (error.code === "42703" || error.message?.toLowerCase().includes("column")) {
          return [];
        }
        throw new Error(error.message);
      }
      const config = (data?.booking_link as BookingLinkConfig | null) ?? null;
      return (config?.services ?? []).map(normalizeService);
    },
  });
}

/**
 * Replace the whole services array on the profile. We merge into the existing
 * booking_link object so other fields (slug, intro, hours, availability,
 * policies, theme, ...) stay intact.
 */
export function useUpdateServices() {
  const qc = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);

  return useMutation({
    mutationFn: async (services: Service[]) => {
      if (!userId) throw new Error("Not signed in");
      const supabase = createClient();

      // Read the existing config first so we don't wipe slug/intro/etc.
      const { data: row, error: readError } = await supabase
        .from("profiles")
        .select("booking_link")
        .eq("id", userId)
        .maybeSingle();
      // If we can't read the current config we must not write: merging into an
      // empty object would erase the rest of the booking link settings.
      if (readError) throw new Error(readError.message);
      const existing = (row?.booking_link as BookingLinkConfig | null) ?? {};

      const next = services.map(normalizeService);
      const merged: BookingLinkConfig = { ...existing, services: next };
      const before = new Set((existing.services ?? []).map((s) => s.name.trim().toLowerCase()));
      const added = next.filter((s) => s.name.trim() && !before.has(s.name.trim().toLowerCase()));

      const { error } = await supabase
        .from("profiles")
        .update({ booking_link: merged })
        .eq("id", userId);
      if (error) throw new Error(error.message);
      return { services: next, added: added.length };
    },
    onSuccess: ({ services, added }) => {
      const minute = new Date().toISOString().slice(0, 16);
      if (added > 0) track("service_created", { dedupeKey: `service_created:${minute}`, props: { added, total: services.length } });
      else track("service_updated", { dedupeKey: `service_updated:${minute}`, props: { total: services.length } });
      qc.invalidateQueries({ queryKey: [KEY] });
      // Booking-link page also reads booking_link; keep both fresh.
      qc.invalidateQueries({ queryKey: ["booking_link"] });
    },
  });
}