"use client";

import React, { useEffect, useState } from "react";
import { ImageIcon } from "lucide-react";
import { api } from "@/lib/api";
import type { AttachmentItem } from "@/types/api";

function AttachmentThumbnail({ item }: { item: AttachmentItem }) {
  const [url, setUrl] = useState<string | null>(null);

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
        if (active) setUrl(null);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [item.id]);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="block">
          <img src={url} alt={item.filename} className="h-36 w-full object-cover" />
        </a>
      ) : (
        <div className="flex h-36 items-center justify-center text-xs text-slate-400">Loading image...</div>
      )}
      <div className="flex items-center justify-between px-2.5 py-1.5 text-xs text-slate-600">
        <span className="truncate font-medium">{item.filename}</span>
        <span>{Math.max(1, Math.round(item.file_size_bytes / 1024))} KB</span>
      </div>
    </div>
  );
}

export function AttachmentGallery({ attachments }: { attachments: AttachmentItem[] }) {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
        <ImageIcon className="h-4 w-4 text-blue-900" />
        <span>Citizen Attached Photo Evidence (Raw Evidence · Not Analyzed by AI)</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {attachments.map((att) => (
          <AttachmentThumbnail key={att.id} item={att} />
        ))}
      </div>
    </div>
  );
}
