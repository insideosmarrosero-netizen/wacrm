"use client";

import { useCallback, useEffect, useState } from "react";
import { FileText, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { errorText, fmtDateTime, openFvFile, uploadFvFile, type FvAttachment } from "@/lib/fv/client";
import { labelOf, type Option } from "@/lib/fv/constants";
import { NativeSelect } from "@/components/fv/ui";

export type AttachmentTarget = { tvCaseId: string } | { refType: string; refId: string };

/** Lista de adjuntos de un registro con carga opcional. Los archivos no se borran. */
export function useAttachments(target: AttachmentTarget) {
  const [items, setItems] = useState<FvAttachment[]>([]);
  const key = "tvCaseId" in target ? `tv:${target.tvCaseId}` : `${target.refType}:${target.refId}`;
  const load = useCallback(async () => {
    const q = createClient().from("fv_attachments").select("*").order("created_at");
    const { data } = "tvCaseId" in target
      ? await q.eq("tv_case_id", target.tvCaseId)
      : await q.eq("ref_type", target.refType).eq("ref_id", target.refId);
    setItems((data ?? []) as FvAttachment[]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
     
    load();
  }, [load]);
  return { items, reload: load };
}

export function AttachmentPanel({
  accountId,
  target,
  kinds,
  canAdd,
  items,
  onAdded,
  nameOf,
  title = "Evidencias",
}: {
  accountId: string | null;
  target: AttachmentTarget;
  kinds: Option[];
  canAdd: boolean;
  items: FvAttachment[];
  onAdded: () => Promise<void> | void;
  nameOf: (id: string | null) => string;
  title?: string;
}) {
  const [kind, setKind] = useState(kinds[0]?.value ?? "evidencia");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !accountId) return;
    setBusy(true);
    try {
      await uploadFvFile({ accountId, file, kind, description, ...("tvCaseId" in target ? { tvCaseId: target.tvCaseId } : { refType: target.refType, refId: target.refId }) });
      toast.success("Archivo adjunto");
      setFile(null);
      setDescription("");
      (e.target as HTMLFormElement).reset();
      await onAdded();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">Sin archivos adjuntos.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-sm">
              <button type="button" className="flex items-center gap-1.5 text-left text-primary hover:underline"
                onClick={() => openFvFile(a.storage_path).catch((err) => toast.error(errorText(err)))}>
                <FileText className="h-3.5 w-3.5" /> {a.file_name}
              </button>
              <span className="text-[11px] text-muted-foreground">
                {labelOf(kinds, a.kind)}{a.description && ` · ${a.description}`} · {nameOf(a.uploaded_by)} · {fmtDateTime(a.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <form onSubmit={upload} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto]">
          <input type="file" required className="text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <div className="sm:w-56"><NativeSelect value={kind} onChange={(v) => setKind(v || kinds[0]?.value)} options={kinds} placeholder="Tipo de archivo" /></div>
          <Input className="h-9" placeholder="Descripción (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <Button type="submit" size="sm" variant="outline" disabled={busy || !file}>
            {busy ? <Loader2 className="animate-spin" /> : <Upload />} Adjuntar
          </Button>
        </form>
      )}
    </div>
  );
}
