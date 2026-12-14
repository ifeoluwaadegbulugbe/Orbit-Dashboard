import { toWhatsAppDigits } from "@/lib/phone";
import type { OpeningHours } from "@/lib/booking-hours";
import type { BookingPolicies, ServiceDeposit } from "@/lib/booking-policies";
/**
 * The public booking profile stored in profiles.booking_link (jsonb).
 * Edited on /booking-link, rendered on /book/<slug>.
 */

export interface BookingService {
  name: string;
  duration_minutes: number;
  price: string;
  deposit?: ServiceDeposit | null;
  /** Public URL of this service's image in the business-photos bucket. Optional. */
  image_url?: string | null;
  /** Short "what's included" text shown under the service name. Optional. */
  description?: string | null;
}

export interface BookingConfig {
  slug: string;
  intro: string;
  services: BookingService[];
  /** Free-text opening hours, e.g. "Mon–Sat · 9am–7pm" (kept in sync with `hours`). */
  availability: string;
  /** Structured opening hours. When set, clients pick from real free times. */
  hours?: OpeningHours;
  /** Area / address shown on the page and used for the Directions button. */
  location?: string;
  /** Instagram handle without @. */
  instagram?: string;
  /** WhatsApp number clients can message, any format. */
  whatsapp?: string;
  /** Public URLs of general portfolio photos (max MAX_PHOTOS). Separate from service images. */
  photos?: string[];
  /** Cancellation, lateness and refund rules clients agree to before booking. */
  policies?: BookingPolicies;
  /** Booking page colours unlocked as a reward (REWARDS in lib/progress/config). */
  theme?: string;
  /** Earned badges shown on the booking page (REWARDS in lib/progress/config). */
  badges?: string[];
}

export const MAX_PHOTOS = 15;
/** Public bucket for both flows: portfolio photos at `{userId}/`, service images at `{userId}/services/`. */
export const PHOTO_BUCKET = "business-photos";

export const DEFAULT_BOOKING_CONFIG: BookingConfig = {
  slug: "",
  intro: "Choose a service and a time that works for you. I'll confirm by message within an hour.",
  services: [{ name: "Initial consultation", duration_minutes: 30, price: "Free" }],
  availability: "Mon–Fri · 9am–6pm",
  location: "",
  instagram: "",
  whatsapp: "",
  photos: [],
};

export function instagramUrl(handle?: string): string | null {
  const h = (handle ?? "").trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, "");
  return h ? `https://instagram.com/${h}` : null;
}

export function whatsappUrl(number?: string, text?: string, dialCode?: string): string | null {
  const digits = toWhatsAppDigits(number, dialCode);
  if (!digits) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export function directionsUrl(location?: string): string | null {
  const l = (location ?? "").trim();
  return l ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l)}` : null;
}