"use client";

import React, { useEffect, useState } from "react";
import { Download, ImageIcon, Maximize2, X } from "lucide-react";
import { api } from "@/lib/api";
import type { AttachmentItem } from "@/types/api";

function AttachmentThumbnail({
  item,
  onOpen,
}: {
  item: AttachmentItem;
  onOpen: (url: string, item: AttachmentItem) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    api
      .fetchAttachmentBlobUrl(item.id)
      .then((u) => {
        objUrl = u;
        if (active) setUrl(u);
      })
      .catch(() => {
        if (active) {
          setUrl(null);
          setFailed(true);
        }
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [item.id]);

  return (
    <div className="group relative overflow-hidden rounded-[12px] border border-[#ddd6ca] bg-[#faf8f4] transition-all hover:border-[#cf6d39]/70">
      {url ? (
        <button
          suppressHydrationWarning
          type="button"
          onClick={() => onOpen(url, item)}
          className="relative block w-full overflow-hidden text-left focus:outline-none"
        >
          <img
            src={url}
            alt={item.filename}
            className="h-40 w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-[8px] bg-[#161614]/70 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
            <Maximize2 className="h-3.5 w-3.5" />
          </span>
        </button>
      ) : (
        <div className="flex h-40 items-center justify-center bg-[#f3efe8] text-xs text-[#78716c]">
          {failed ? "Preview unavailable" : "Loading photo..."}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-[#e6dfd4] px-3 py-2 text-xs text-[#44403c]">
        <span className="truncate font-medium text-[#161614]">{item.filename}</span>
        <span className="shrink-0 font-mono text-[10px] text-[#78716c]">
          {Math.max(1, Math.round(item.file_size_bytes / 1024))} KB
        </span>
      </div>
    </div>
  );
}

export function AttachmentGallery({ attachments }: { attachments: AttachmentItem[] }) {
  const [lightbox, setLightbox] = useState<{ url: string; item: AttachmentItem } | null>(null);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div className="mt-3 rounded-[14px] border border-[#e0d9cc] bg-[#f3efe8] p-3.5">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#161614]">
            <ImageIcon className="h-4 w-4 text-[#cf6d39]" />
            <span>Photo Evidence ({attachments.length})</span>
          </div>
          <span className="font-mono text-[10px] text-[#78716c]">Click photo to inspect</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {attachments.map((att) => (
            <AttachmentThumbnail
              key={att.id}
              item={att}
              onOpen={(url, item) => setLightbox({ url, item })}
            />
          ))}
        </div>
      </div>

      {/* Full-Screen Photo Lightbox Modal */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#121210]/85 p-4 backdrop-blur-sm sm:p-8"
          onClick={() => setLightbox(null)}
        >
          <div
            className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-[18px] border border-white/15 bg-[#1f1e1b] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3 text-white">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{lightbox.item.filename}</p>
                <p className="font-mono text-[10px] text-[#a8a29e]">
                  {lightbox.item.content_type} ·{" "}
                  {Math.max(1, Math.round(lightbox.item.file_size_bytes / 1024))} KB
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a
                  href={lightbox.url}
                  download={lightbox.item.filename}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </a>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setLightbox(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-white/15 bg-white/10 text-white hover:bg-white/20"
                  aria-label="Close preview"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto bg-[#121210] p-4">
              <img
                src={lightbox.url}
                alt={lightbox.item.filename}
                className="max-h-[72dvh] max-w-full rounded-[10px] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
