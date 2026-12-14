"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Scissors, Plus, Trash2, Save, ArrowRight, Sparkles, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { useCurrency } from "@/hooks/useCurrency";
import { cleanDeposit, depositForService } from "@/lib/booking-policies";
import { Button } from "@/components/ui/Button";
import { useServices, useUpdateServices } from "@/hooks/useServices";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/stores/toastStore";
import { ServiceImageUpload, deleteServiceImage } from "@/components/booking/ServiceImageUpload";
import {
  DEFAULT_SERVICES_BY_TYPE,
  BUSINESS_TYPE_LABELS,
  type BusinessType,
  type Service,
} from "@/types";

/**
 * A service plus a client-only key. Rows used to be identified by their index,
 * but an image upload finishes later, and by then the owner may have removed
 * another row. A stable key makes sure the image lands on the right service.
 * The key is never saved.
 */
interface Row {
  key: string;
  data: Service;
}

let rowCounter = 0;
const toRow = (data: Service): Row => ({ key: `row-${++rowCounter}`, data });

const DESCRIPTION_MAX = 240;

/**
 * Central place for the business owner to manage the services they offer.
 * Everything else - the public booking page, the new booking dialog, the
 * invoice builder - reads from this same list.
 */
export default function ServicesPage() {
  const profile = useAuthStore((s) => s.profile);
  const userId = useAuthStore((s) => s.user?.id) ?? profile?.id ?? null;
  const { data: remoteServices = [], isLoading } = useServices();
  const update = useUpdateServices();
  const { symbol, format } = useCurrency();

  // Local editable copy. We hydrate from the server list, then let the user
  // freely edit and only persist when they tap Save.
  const [rows, setRows] = useState<Row[]>([]);
  const [hydrated, setHydrated] = useState(false);
  // Rows with an image upload in flight. Save waits until this is empty.
  const [uploadingKeys, setUploadingKeys] = useState<string[]>([]);
  // Image files that are no longer used by any row. They are deleted from
  // storage only after a successful Save, so a service that was never saved
  // doesn't end up pointing at a deleted file.
  const orphans = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!hydrated && !isLoading) {
      setRows(remoteServices.map(toRow));
      setHydrated(true);
    }
  }, [remoteServices, isLoading, hydrated]);

  function updateService(key: string, patch: Partial<Service>) {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, data: { ...r.data, ...patch } } : r)));
  }

  function addService() {
    setRows((list) => [
      ...list,
      toRow({ name: "", duration_minutes: 60, price: "", image_url: null, description: null }),
    ]);
  }

  function removeService(key: string) {
    const row = rows.find((r) => r.key === key);
    if (row?.data.image_url) orphans.current.add(row.data.image_url);
    setRows((list) => list.filter((r) => r.key !== key));
    setUploadingKeys((keys) => keys.filter((k) => k !== key));
  }

  function loadDefaults() {
    const type = (profile?.business_type as BusinessType) ?? "other";
    const defaults = DEFAULT_SERVICES_BY_TYPE[type] ?? DEFAULT_SERVICES_BY_TYPE.other;
    // Append, don't replace, so an owner who already has some services
    // doesn't lose them.
    setRows((list) => {
      const existing = new Set(list.map((r) => r.data.name.trim().toLowerCase()));
      const additions = defaults
        .filter((d) => !existing.has(d.name.trim().toLowerCase()))
        .map((d) => toRow({ ...d, image_url: null, description: null }));
      return [...list, ...additions];
    });
    toast("Suggestions added. Tweak and Save.", "success");
  }

  const setUploading = useCallback((key: string, busy: boolean) => {
    setUploadingKeys((keys) => {
      const has = keys.includes(key);
      if (busy) return has ? keys : [...keys, key];
      return has ? keys.filter((k) => k !== key) : keys;
    });
  }, []);

  async function cleanupOrphans(saved: Service[]) {
    if (!userId) return;
    const stillUsed = new Set(saved.map((s) => s.image_url).filter((u): u is string => !!u));
    const doomed = Array.from(orphans.current).filter((u) => !stillUsed.has(u));
    orphans.current = new Set();
    await Promise.all(doomed.map((u) => deleteServiceImage(userId, u)));
  }

  async function handleSave() {
    if (uploadingKeys.length > 0) {
      toast("Wait for the image to finish uploading, then save.", "danger");
      return;
    }

    // Light validation: at least one service with a name. Every field of a
    // service is carried over, including image_url and description.
    const kept: Row[] = [];
    for (const { key, data: s } of rows) {
      const name = s.name.trim();
      if (!name) {
        // A nameless row isn't saved, so its image isn't needed either.
        if (s.image_url) orphans.current.add(s.image_url);
        continue;
      }
      kept.push({
        key,
        data: {
          ...s,
          name,
          duration_minutes: Number.isFinite(s.duration_minutes) ? s.duration_minutes : 60,
          price: s.price.trim(),
          deposit: cleanDeposit(s.deposit),
          image_url: s.image_url?.trim() || null,
          description: s.description?.trim() || null,
        },
      });
    }
    const cleaned = kept.map((r) => r.data);

    try {
      await update.mutateAsync(cleaned);
      setRows(kept);
      toast(
        cleaned.length === 0
          ? "Services list saved (empty)"
          : `Saved ${cleaned.length} ${cleaned.length === 1 ? "service" : "services"}`,
        "success",
      );
      void cleanupOrphans(cleaned);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save services", "danger");
    }
  }

  const isEmpty = !isLoading && rows.length === 0;
  const isUploading = uploadingKeys.length > 0;

  return (
    <div className="space-y-8 max-w-4xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-page font-bold">Services</h1>
          <p className="text-lead text-[var(--color-ink-light)] mt-2">
            Build your menu once. Clients pick from it on your booking link, and you pick
            from it when scheduling or invoicing.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <Link
            href="/booking-link"
            className="inline-flex items-center gap-1.5 text-small font-semibold text-[var(--color-ink-light)] hover:text-[var(--color-primary)] transition-colors"
          >
            Booking link <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* Empty state */}
      {isEmpty && (
        <div className="bg-white rounded-[var(--radius-2xl)] border border-[var(--color-border)] shadow-soft-sm p-8 sm:p-12 text-center">
          <div className="w-16 h-16 rounded-2xl bg-[var(--color-primary-subtle)] mx-auto mb-5 flex items-center justify-center">
            <Scissors className="h-7 w-7 text-[var(--color-primary)]" />
          </div>
          <h2 className="text-section font-bold tracking-tight">Add your first service</h2>
          <p className="mt-3 text-body text-[var(--color-ink-light)] max-w-md mx-auto leading-relaxed">
            Each service has a name, an estimated duration, and a price. You can add a photo and a short
            description too. We can pre-fill common services for your business type if you want a head start.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button onClick={loadDefaults} leftIcon={<Sparkles className="h-4 w-4" />}>
              Use suggested services
            </Button>
            <button
              onClick={addService}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-small font-semibold bg-white border border-[var(--color-border)] hover:border-[var(--color-primary)]/40 transition-colors"
            >
              <Plus className="h-4 w-4" /> Add manually
            </button>
          </div>
          {profile?.business_type && (
            <p className="mt-4 text-tiny text-[var(--color-muted)]">
              Suggestions tailored for {BUSINESS_TYPE_LABELS[profile.business_type as BusinessType]}.
            </p>
          )}
        </div>
      )}

      {/* List */}
      {!isEmpty && (
        <div className="bg-white rounded-[var(--radius-2xl)] border border-[var(--color-border)] shadow-soft-sm overflow-hidden">
          <div className="px-4 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[var(--color-border)]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[var(--color-primary-subtle)] flex items-center justify-center">
                <Scissors className="h-4 w-4 text-[var(--color-primary)]" />
              </div>
              <div>
                <h2 className="text-card-title font-semibold">
                  {rows.length} {rows.length === 1 ? "service" : "services"}
                </h2>
                <p className="text-small text-[var(--color-muted)]">
                  Price can be free-form (e.g. &quot;$80&quot;, &quot;From N5,000&quot;, &quot;Free consult&quot;).
                </p>
              </div>
            </div>

            <button
              onClick={loadDefaults}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-small font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-subtle)] transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" /> Add suggestions
            </button>
          </div>

          {/* Loading shimmer */}
          {isLoading && !hydrated && (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-20 rounded-[var(--radius-lg)] skeleton" />
              ))}
            </div>
          )}

          {/* Editable rows */}
          {hydrated && (
            <div className="divide-y divide-[var(--color-border)]">
              {rows.map(({ key, data: s }) => (
                <div key={key} className="px-4 sm:px-6 py-5 space-y-4">
                  <Input
                    label="Service name"
                    placeholder="e.g. Full bridal makeup"
                    value={s.name}
                    onChange={(e) => updateService(key, { name: e.target.value })}
                  />

                  {userId && (
                    <ServiceImageUpload
                      userId={userId}
                      imageUrl={s.image_url}
                      onChange={(url) => updateService(key, { image_url: url })}
                      onOrphan={(url) => orphans.current.add(url)}
                      onUploadingChange={(busy) => setUploading(key, busy)}
                    />
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                    <Input
                      label="Duration (min)"
                      type="number"
                      min={0}
                      value={s.duration_minutes}
                      onChange={(e) =>
                        updateService(key, { duration_minutes: parseInt(e.target.value, 10) || 0 })
                      }
                    />
                    <Input
                      label="Price"
                      placeholder="$80 or Free"
                      value={s.price}
                      onChange={(e) => updateService(key, { price: e.target.value })}
                    />
                  </div>

                  <Textarea
                    label="Description (optional)"
                    placeholder="Describe what's included in this service."
                    rows={2}
                    maxLength={DESCRIPTION_MAX}
                    value={s.description ?? ""}
                    onChange={(e) => updateService(key, { description: e.target.value })}
                  />

                  <DepositRow
                    service={s}
                    symbol={symbol}
                    format={format}
                    onChange={(deposit) => updateService(key, { deposit })}
                  />

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeService(key)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-small font-semibold text-[var(--color-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-light)]/30 transition-colors"
                      aria-label={`Remove ${s.name || "service"}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove service
                    </button>
                  </div>
                </div>
              ))}

              <div className="px-4 sm:px-6 py-4">
                <button
                  type="button"
                  onClick={addService}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-small font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-subtle)] transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" /> Add another service
                </button>
              </div>
            </div>
          )}

          {/* Footer actions */}
          <div className="px-4 sm:px-6 py-5 border-t border-[var(--color-border)] flex items-center justify-end gap-3 bg-[var(--color-canvas)]/40">
            {isUploading && (
              <span className="text-small text-[var(--color-muted)]">Uploading image...</span>
            )}
            <Button
              onClick={handleSave}
              loading={update.isPending}
              disabled={isUploading}
              leftIcon={
                update.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />
              }
            >
              Save services
            </Button>
          </div>
        </div>
      )}

      {/* Helper card */}
      <div className="rounded-[var(--radius-2xl)] border border-dashed border-[var(--color-border)] bg-white/60 px-4 sm:px-6 py-5">
        <h3 className="text-card-title font-semibold mb-1.5">Where these show up</h3>
        <ul className="text-small text-[var(--color-ink-light)] leading-relaxed space-y-1.5">
          <li>· Your public booking link, with each service&apos;s photo and description (<Link href="/booking-link" className="text-[var(--color-primary)] font-semibold">manage link</Link>)</li>
          <li>· The &quot;New booking&quot; dialog in the Work tab</li>
          <li>· The invoice builder (services become invoice line items)</li>
          <li>· Deposits: when you confirm a booking, Orbit sends the client a link to pay the deposit, and invoices the rest</li>
        </ul>
      </div>
    </div>
  );
}

/** "No deposit" / fixed amount / percentage of the price, under each service. */
function DepositRow({ service, symbol, format, onChange }: {
  service: Service;
  symbol: string;
  format: (n: number) => string;
  onChange: (deposit: Service["deposit"]) => void;
}) {
  const kind = service.deposit?.kind ?? "";
  const amount = depositForService({ ...service, deposit: cleanDeposit(service.deposit) });
  return (
    <div className="flex flex-wrap items-center gap-2 text-small">
      <span className="text-[var(--color-ink-light)] font-semibold">Deposit</span>
      <Select
        aria-label={`Deposit for ${service.name || "this service"}`}
        className="w-auto"
        value={kind}
        onChange={(e) => {
          const k = e.target.value;
          onChange(k === "fixed" || k === "percent" ? { kind: k, value: service.deposit?.value ?? (k === "percent" ? 30 : 0) } : null);
        }}
      >
        <option value="">No deposit</option>
        <option value="fixed">Fixed amount</option>
        <option value="percent">% of price</option>
      </Select>
      {kind && (
        <Input
          aria-label={kind === "percent" ? "Deposit percentage" : "Deposit amount"}
          type="number"
          min={1}
          max={kind === "percent" ? 100 : undefined}
          className="w-28"
          icon={kind === "fixed" ? <span className="text-small">{symbol}</span> : undefined}
          placeholder={kind === "percent" ? "30" : "5000"}
          value={service.deposit?.value || ""}
          onChange={(e) => onChange({ kind: kind as "fixed" | "percent", value: Number(e.target.value) })}
        />
      )}
      {kind === "percent" && <span className="text-[var(--color-muted)]">%</span>}
      {kind && (
        <span className="text-tiny text-[var(--color-muted)]">
          {amount > 0 ? `Client pays ${format(amount)} to secure the booking` : kind === "percent" ? "Add a price with a number to use a percentage" : "Enter an amount"}
        </span>
      )}
    </div>
  );
}