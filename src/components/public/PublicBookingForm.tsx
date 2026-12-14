"use client";

import { useEffect, useState } from "react";
import { Calendar, Clock, User, Mail, Phone, MessageSquare, Check, Loader2, ShieldCheck, Image as ImageIcon } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Button } from "@/components/ui/Button";
import { ymdInZone } from "@/lib/time/ymd";
import { displayPrice, prettyTime } from "@/lib/booking-hours";

interface Service {
  name: string;
  duration_minutes: number;
  price: string;
  /** Display only. Never part of the booking request. */
  image_url?: string | null;
  description?: string | null;
}

interface PublicBookingFormProps {
  /** The business's country dialling code, for the phone example. */
  dialCode?: string;
  slug: string;
  businessName: string;
  services: Service[];
  /** Prefill from a "Book again" link. */
  initialServices?: string[];
  initialName?: string;
  initialPhone?: string;
  initialEmail?: string;
  /** The business has opening hours set: clients pick from free times. */
  hasHours?: boolean;
  /** Currency symbol for plain-number prices ("5000" -> "₦5,000"). */
  currencySymbol?: string;
  /** Deposit for each service (same order as `services`), 0 = none. */
  deposits?: number[];
  /** The business's booking policies as sentences; the client must agree to them. */
  policies?: string[];
}

export function PublicBookingForm({
  slug, businessName, services, initialServices = [], initialName = "", initialPhone = "", initialEmail = "", dialCode = "234", hasHours = false, currencySymbol = "₦",
  deposits = [], policies = [],
}: PublicBookingFormProps) {
  const [agreed, setAgreed] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState<number[]>(() => {
    const wanted = initialServices.map((n) => n.trim().toLowerCase());
    return services.map((s, i) => (wanted.includes(s.name.trim().toLowerCase()) ? i : -1)).filter((i) => i >= 0);
  });
  const [date, setDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [time, setTime] = useState(hasHours ? "" : "10:00");
  // Free start times for the chosen date (only when the business set hours).
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [phone, setPhone] = useState(initialPhone);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleService(i: number) {
    setSelectedIndices((prev) =>
      prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i],
    );
  }

  const selectedServices = selectedIndices.map((i) => services[i]).filter(Boolean);
  const totalMinutes = selectedServices.reduce((sum, s) => sum + (s.duration_minutes || 0), 0);
  const depositTotal = selectedIndices.reduce((sum, i) => sum + (deposits[i] || 0), 0);
  const money = (n: number) => `${currencySymbol}${n.toLocaleString("en-NG")}`;
  // Agreeing is needed when there are rules to agree to, or a deposit to pay.
  const needsAgreement = policies.length > 0 || depositTotal > 0;

  // Fetch free times whenever the date or the chosen services' length changes.
  const durationForSlots = totalMinutes || 60;
  useEffect(() => {
    if (!hasHours || !date) return;
    let cancelled = false;
    setSlotsLoading(true);
    fetch(`/api/public/availability?slug=${encodeURIComponent(slug)}&date=${date}&duration=${durationForSlots}`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return;
        const list: string[] = Array.isArray(j.slots) ? j.slots : [];
        setSlots(list);
        setTime((t) => (list.includes(t) ? t : ""));
      })
      .catch(() => { if (!cancelled) setSlots([]); })
      .finally(() => { if (!cancelled) setSlotsLoading(false); });
    return () => { cancelled = true; };
  }, [hasHours, date, durationForSlots, slug]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (hasHours && !time) {
      setError("Please pick a time.");
      return;
    }
    if (!name.trim() || (!phone.trim() && !email.trim())) {
      setError("Please add your name and at least one way to reach you (phone or email)");
      return;
    }
    if (services.length === 0) {
      setError("This business hasn't added any services yet. Reach out directly.");
      return;
    }
    if (selectedIndices.length === 0) {
      setError("Please select at least one service.");
      return;
    }
    if (needsAgreement && !agreed) {
      setError(`Please read and agree to ${businessName}'s booking policies.`);
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/public/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          services: selectedServices.map((s) => s.name),
          date,
          time,
          customer: {
            name: name.trim(),
            email: email.trim() || null,
            phone: phone.trim() || null,
          },
          notes: notes.trim() || null,
          acceptPolicies: needsAgreement ? agreed : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Could not send your booking");
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your booking");
    } finally {
      setSubmitting(false);
    }
  }

  // ── Success state ──────────────────────────────────────────────────────
  if (submitted) {
    return (
      <div className="text-center py-6">
        <div className="w-16 h-16 rounded-full bg-[var(--color-success)] mx-auto mb-5 flex items-center justify-center">
          <Check className="h-8 w-8 text-white" strokeWidth={3} />
        </div>
        <h2 className="text-section font-bold tracking-tight mb-3">
          Booking request sent
        </h2>
        <p className="text-body text-[var(--color-ink-light)] leading-relaxed max-w-md mx-auto">
          {businessName} will confirm by WhatsApp or email soon. Keep an eye on your messages.
        </p>
        {depositTotal > 0 && (
          <p className="mt-3 text-small text-[var(--color-ink-mid)] max-w-md mx-auto">
            Once it&apos;s confirmed, you&apos;ll get a link to pay your {money(depositTotal)} deposit to secure your booking.
          </p>
        )}
      </div>
    );
  }

  // ── Form ────────────────────────────────────────────────────────────────
  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <div className="px-4 py-3 rounded-[var(--radius-md)] bg-[var(--color-danger-light)] text-small text-[var(--color-danger-deep)] leading-relaxed">
          {error}
        </div>
      )}

      {/* Service picker */}
      {services.length > 0 && (
        <div>
          <label className="block text-small font-semibold text-[var(--color-ink)] mb-2">
            Select services{" "}
            <span className="font-normal text-[var(--color-muted)]">(choose one or more)</span>
          </label>
          <div className="space-y-2">
            {services.map((s, i) => {
              const isSelected = selectedIndices.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => toggleService(i)}
                  aria-pressed={isSelected}
                  className={`w-full flex items-start gap-3 sm:gap-4 p-3 sm:p-4 rounded-[var(--radius-lg)] border-2 transition-all text-left ${
                    isSelected
                      ? "border-[var(--color-primary)] bg-[var(--color-primary-subtle)]"
                      : "border-[var(--color-border)] bg-white hover:border-[var(--color-primary)]/30"
                  }`}
                >
                  <ServiceThumb key={s.image_url ?? "none"} src={s.image_url} />

                  <div className="min-w-0 flex-1">
                    <div className="text-body font-semibold text-[var(--color-ink)] break-words leading-snug">
                      {s.name || "Untitled service"}
                    </div>
                    {s.description?.trim() && (
                      <p className="mt-0.5 text-small text-[var(--color-ink-light)] leading-snug line-clamp-3 break-words">
                        {s.description.trim()}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-body font-bold text-[var(--color-ink)] leading-snug">
                        {displayPrice(s.price, currencySymbol)}
                      </span>
                      <span className="text-small text-[var(--color-muted)]">
                        {s.duration_minutes ? `${s.duration_minutes} min` : "Duration TBC"}
                      </span>
                    </div>
                    {deposits[i] > 0 && (
                      <div className="text-tiny font-semibold text-[var(--color-primary-dark)] mt-0.5">{money(deposits[i])} deposit</div>
                    )}
                  </div>

                  {/* Checkbox indicator */}
                  <div
                    className={`flex-shrink-0 mt-0.5 w-5 h-5 rounded-[var(--radius-sm)] border-2 flex items-center justify-center transition-colors ${
                      isSelected
                        ? "border-[var(--color-primary)] bg-[var(--color-primary)]"
                        : "border-[var(--color-border)] bg-white"
                    }`}
                  >
                    {isSelected && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Summary strip — visible when 2+ services are selected */}
          {selectedIndices.length > 1 && (
            <div className="mt-3 px-4 py-2.5 rounded-[var(--radius-md)] bg-[var(--color-primary-subtle)] border border-[var(--color-primary)]/20 flex items-center justify-between text-small">
              <span className="text-[var(--color-primary-dark)] font-medium">
                {selectedIndices.length} services selected
              </span>
              {totalMinutes > 0 && (
                <span className="text-[var(--color-muted)]">
                  ≈ {totalMinutes} min total
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Date + time */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Input
          label="Preferred date"
          type="date"
          icon={<Calendar className="h-4 w-4" />}
          value={date}
          min={ymdInZone(new Date(), "Africa/Lagos")}
          onChange={(e) => setDate(e.target.value)}
          required
        />
        {!hasHours && (
          <Input
            label="Preferred time"
            type="time"
            icon={<Clock className="h-4 w-4" />}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            required
          />
        )}
      </div>

      {hasHours && (
        <div>
          <span className="flex items-center gap-2 text-small font-semibold text-[var(--color-ink)] mb-2">
            <Clock className="h-4 w-4 text-[var(--color-muted)]" /> Available times
          </span>
          {slotsLoading ? (
            <div className="h-11 rounded-[var(--radius-lg)] skeleton" />
          ) : slots && slots.length > 0 ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Available times">
              {slots.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={time === s} onClick={() => setTime(s)}
                  className={`h-11 rounded-[var(--radius-lg)] border text-small font-semibold transition-colors ${time === s
                    ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white"
                    : "border-[var(--color-border)] bg-white text-[var(--color-ink)] hover:border-[var(--color-primary)]/50"}`}>
                  {prettyTime(s)}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-small text-[var(--color-ink-light)] bg-[var(--color-canvas)] rounded-[var(--radius-lg)] px-4 py-3">
              No free times on this day. Please pick another date.
            </p>
          )}
        </div>
      )}

      {/* Customer info */}
      <div className="space-y-4">
        <Input
          label="Your name"
          icon={<User className="h-4 w-4" />}
          placeholder="e.g. Sade Adekunle"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Phone"
            type="tel"
            icon={<Phone className="h-4 w-4" />}
            placeholder={`+${dialCode} 801 234 5678`}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            hint="Used for WhatsApp confirmation"
          />
          <Input
            label="Email (optional)"
            type="email"
            icon={<Mail className="h-4 w-4" />}
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <Textarea
          label="Anything else? (optional)"
          placeholder="Special requests, location, etc."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      {/* Deposit + policies */}
      {needsAgreement && (
        <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-small font-semibold text-[var(--color-ink)]">
            <ShieldCheck className="h-4 w-4 text-[var(--color-primary)]" /> Before you book
          </div>
          {depositTotal > 0 && (
            <p className="text-small text-[var(--color-ink-mid)] leading-relaxed">
              A <b>{money(depositTotal)} deposit</b> secures this booking. You&apos;ll get a secure link to pay it once {businessName} confirms.
            </p>
          )}
          {policies.length > 0 && (
            <ul className="space-y-1.5 text-small text-[var(--color-ink-mid)] leading-relaxed list-disc pl-5">
              {policies.map((l) => <li key={l}>{l}</li>)}
            </ul>
          )}
          <label className="flex items-start gap-3 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[var(--color-primary)]"
            />
            <span className="text-small font-semibold text-[var(--color-ink)]">
              I agree to {businessName}&apos;s booking {depositTotal > 0 && policies.length === 0 ? "terms" : "policies"}
            </span>
          </label>
        </div>
      )}

      {/* Submit */}
      <Button
        type="submit"
        size="lg"
        fullWidth
        loading={submitting}
        leftIcon={submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Calendar className="h-4 w-4" />}
      >
        {submitting ? "Sending..." : `Send booking request to ${businessName}`}
      </Button>

      <p className="text-tiny text-center text-[var(--color-muted)]">
        <MessageSquare className="inline h-3 w-3 mr-1" />
        {businessName} will confirm by WhatsApp or email. This is a request, not a guaranteed slot.
      </p>
    </form>
  );
}

/**
 * Square thumbnail for a service. Without an image (or if it fails to load) a
 * neutral placeholder is shown, so the row always keeps the same shape.
 */
function ServiceThumb({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="h-[72px] w-[72px] sm:h-24 sm:w-24 flex-shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] flex items-center justify-center">
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <ImageIcon className="h-6 w-6 text-[var(--color-muted)] opacity-60" aria-hidden="true" />
      )}
    </div>
  );
}