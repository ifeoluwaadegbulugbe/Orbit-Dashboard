"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ImagePlus, ImageOff, Loader2, RefreshCw, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { PHOTO_BUCKET } from "@/lib/booking-profile";

/**
 * One optional image for one service. Images are shrunk in the browser
 * (max 1600px, JPEG) before upload so they load fast on mobile data, then
 * stored in the existing public `business-photos` bucket under the owner's
 * own folder: `{userId}/services/{unique-name}.jpg`.
 *
 * The component only reports the new URL through `onChange`. Saving it into
 * `profiles.booking_link.services` is the parent's job.
 */

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_DIMENSION = 1600;
/** Raw file size cap. Images are shrunk before upload, so this only blocks huge originals. */
const MAX_FILE_MB = 15;
const SERVICES_FOLDER = "services";

/**
 * Storage path for a public URL, or null when the URL is not one of this
 * user's own service images. Anything outside `{userId}/services/` (other
 * users' files, old portfolio photos, foreign URLs) is never touched.
 */
export function serviceImagePath(url: string, userId: string): string | null {
  if (!url || !userId) return null;
  const marker = `/${PHOTO_BUCKET}/`;
  const at = url.indexOf(marker);
  if (at === -1) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.slice(at + marker.length).split("?")[0]);
  } catch {
    return null;
  }
  if (path.split("/").includes("..")) return null;
  return path.startsWith(`${userId}/${SERVICES_FOLDER}/`) ? path : null;
}

/** Delete one of the current user's service images. Returns true if it was removed. */
export async function deleteServiceImage(userId: string, url: string | null | undefined): Promise<boolean> {
  if (!url) return false;
  const path = serviceImagePath(url, userId);
  if (!path) return false;
  const { error } = await createClient().storage.from(PHOTO_BUCKET).remove([path]);
  if (error) {
    console.warn("[service-image] could not delete", path, error.message);
    return false;
  }
  return true;
}

export interface ServiceImageUploadProps {
  userId: string;
  imageUrl?: string | null;
  /** Called with the new public URL after a successful upload, or null after Remove. */
  onChange: (url: string | null) => void;
  /**
   * Called with the previous URL once it is no longer used (replaced or
   * removed). Pass this when the change is only saved later, so the parent can
   * delete the file after saving. Without it the old file is deleted right away.
   */
  onOrphan?: (url: string) => void;
  /** Lets the parent hold back Save while an upload is running. */
  onUploadingChange?: (uploading: boolean) => void;
  /** One-line control (44px high) for use inside a row of inputs. */
  compact?: boolean;
  /** Receives error messages instead of showing them under the control (useful in compact mode). */
  onError?: (message: string) => void;
}

export function ServiceImageUpload({ userId, imageUrl, onChange, onOrphan, onUploadingChange, compact = false, onError }: ServiceImageUploadProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  // Keep the latest callback without re-running effects, and make sure the
  // parent is told "not uploading" if this row disappears mid-upload.
  const uploadingCb = useRef(onUploadingChange);
  const isUploading = useRef(false);
  useEffect(() => { uploadingCb.current = onUploadingChange; }, [onUploadingChange]);
  useEffect(() => () => { if (isUploading.current) uploadingCb.current?.(false); }, []);

  function setBusy(busy: boolean) {
    isUploading.current = busy;
    setUploading(busy);
    uploadingCb.current?.(busy);
  }

  function fail(message: string) {
    if (onError) onError(message);
    else setError(message);
  }

  function release(previous: string) {
    if (onOrphan) onOrphan(previous);
    else void deleteServiceImage(userId, previous);
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!ACCEPTED_TYPES.includes(file.type)) {
      fail("That file type isn't supported. Use a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      fail(`That image is too large. Choose one under ${MAX_FILE_MB} MB.`);
      return;
    }
    if (!userId) {
      fail("You need to be signed in to upload an image.");
      return;
    }

    const previous = imageUrl || null;
    setBusy(true);
    try {
      const blob = await shrink(file, MAX_DIMENSION);
      const path = `${userId}/${SERVICES_FOLDER}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;
      const supabase = createClient();
      const { error: uploadError } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, {
        contentType: "image/jpeg",
        cacheControl: "31536000",
      });
      if (uploadError) throw uploadError;
      const url = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;

      // The new image is safely stored. Only now switch to it and let go of the old one.
      onChange(url);
      if (previous && previous !== url) release(previous);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fail(
        msg.toLowerCase().includes("bucket")
          ? "Photo storage isn't set up yet - run migration 017 in Supabase."
          : `Couldn't upload that image: ${msg}`,
      );
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function handleRemove() {
    if (!imageUrl || uploading) return;
    setError(null);
    const previous = imageUrl;
    onChange(null);
    release(previous);
  }

  const showImage = !!imageUrl && failedUrl !== imageUrl;

  const fileInput = (
    <input
      id={inputId}
      ref={inputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp"
      className="hidden"
      disabled={uploading}
      onChange={(e) => void handleFile(e.target.files?.[0])}
    />
  );

  if (compact) {
    return (
      <div>
        <label htmlFor={inputId} className="block text-small font-semibold mb-2 whitespace-nowrap">
          Image <span className="font-normal text-[var(--color-muted)]">(optional)</span>
        </label>
        {fileInput}
        {imageUrl ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
              title="Replace image"
              aria-label="Replace service image"
              className="relative h-11 w-11 flex-shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white flex items-center justify-center hover:border-[var(--color-primary)]/50 transition-colors"
            >
              {showImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrl}
                  alt=""
                  className={`h-full w-full object-cover ${uploading ? "opacity-40" : ""}`}
                  onError={() => setFailedUrl(imageUrl)}
                />
              ) : (
                <ImageOff className="h-4 w-4 text-[var(--color-muted)]" aria-hidden="true" />
              )}
              {uploading && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--color-muted)]" />
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={handleRemove}
              disabled={uploading}
              title="Remove image"
              aria-label="Remove service image"
              className="h-9 w-9 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-light)]/30 transition-colors flex items-center justify-center disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="h-11 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-3.5 rounded-[var(--radius-md)] border-2 border-dashed border-[var(--color-border)] hover:border-[var(--color-primary)]/50 text-small font-semibold text-[var(--color-ink-light)] hover:text-[var(--color-primary)] whitespace-nowrap transition-colors disabled:opacity-60"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            {uploading ? "Uploading..." : "Upload image"}
          </button>
        )}
        {error && (
          <p role="alert" className="mt-1 text-tiny font-semibold text-[var(--color-danger)]">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-md">
      <label htmlFor={inputId} className="block text-small font-semibold mb-2">
        Service image (optional)
      </label>

      {fileInput}

      {imageUrl ? (
        <div className="flex items-center gap-4">
          <div className="relative h-24 w-24 sm:h-28 sm:w-28 flex-shrink-0 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-canvas)] flex items-center justify-center">
            {showImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageUrl}
                alt="Service preview"
                className={`h-full w-full object-cover transition-opacity ${uploading ? "opacity-40" : ""}`}
                onError={() => setFailedUrl(imageUrl)}
              />
            ) : (
              <ImageOff className="h-6 w-6 text-[var(--color-muted)]" aria-label="Image could not be loaded" />
            )}
            {uploading && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--color-muted)]" />
              </div>
            )}
          </div>
          <div className="flex flex-col items-start gap-1.5">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-small font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-subtle)] transition-colors disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> {uploading ? "Uploading..." : "Replace"}
            </button>
            <button
              type="button"
              onClick={handleRemove}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-small font-semibold text-[var(--color-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-light)]/30 transition-colors disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="w-full flex items-center gap-3 rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--color-border)] hover:border-[var(--color-primary)]/50 px-4 py-4 text-left transition-colors disabled:opacity-60"
        >
          <span className="w-10 h-10 rounded-xl bg-[var(--color-primary-subtle)] flex items-center justify-center flex-shrink-0">
            {uploading ? (
              <Loader2 className="h-5 w-5 animate-spin text-[var(--color-primary)]" />
            ) : (
              <ImagePlus className="h-5 w-5 text-[var(--color-primary)]" />
            )}
          </span>
          <span className="min-w-0">
            <span className="block text-small font-semibold">{uploading ? "Uploading..." : "Upload an image"}</span>
            <span className="block text-tiny text-[var(--color-muted)]">JPG, PNG or WebP</span>
            <span className="block text-tiny text-[var(--color-muted)]">Add a photo that represents this service.</span>
          </span>
        </button>
      )}

      {error && (
        <p role="alert" className="mt-2 text-tiny font-semibold text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}

async function shrink(file: File, maxDim: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  // JPEG has no transparency: paint white first so transparent PNGs don't turn black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not process image"))), "image/jpeg", 0.85),
  );
}