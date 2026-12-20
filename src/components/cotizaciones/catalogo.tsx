"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, ImagePlus, Pencil, Plus, Search, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { CSV_TEMPLATE, parseProductsCsv, type ProductRow } from "@/lib/cotizaciones/csv";
import { DEFAULT_SETTINGS, MAX_PRODUCT_IMAGES, isAstra, money, type Product, type QuoteSettings } from "@/lib/cotizaciones/model";
import { prepareImage, removeMedia, signedUrls, uploadMedia } from "@/lib/cotizaciones/image-upload";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass } from "@/components/operaciones/shared";
import { loadSettings } from "./lista";

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function Catalogo() {
  const { accountId, canEditSettings } = useAuth();
  const [rows, setRows] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [preview, setPreview] = useState<{ rows: ProductRow[]; errors: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error: err } = await createClient()
      .from("ops_products")
      .select("*")
      .eq("account_id", accountId)
      .order("line", { nullsFirst: false })
      .order("name");
    if (err) setError("No se pudo cargar el catálogo.");
    else {
      setError(null);
      setRows((data ?? []) as Product[]);
    }
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load
    load();
  }, [load]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (rows ?? []).filter(
      (p) => (showInactive || p.active) && (!term || `${p.code} ${p.name} ${p.line ?? ""}`.toLowerCase().includes(term)),
    );
  }, [rows, q, showInactive]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) return toast.error("El archivo supera 2 MB.");
    const text = await file.text();
    setPreview(parseProductsCsv(text));
    if (fileRef.current) fileRef.current.value = "";
  };

  const importRows = async () => {
    if (!preview || !accountId) return;
    const payload = preview.rows.map((r) => ({ ...r, account_id: accountId, active: true }));
    const db = createClient();
    for (let i = 0; i < payload.length; i += 200) {
      const { error: err } = await db.from("ops_products").upsert(payload.slice(i, i + 200), { onConflict: "account_id,code" });
      if (err) {
        toast.error(`Se detuvo la carga en la fila ${i + 2}: ${err.message}`);
        load();
        return;
      }
    }
    toast.success(`${payload.length} productos cargados o actualizados`);
    setPreview(null);
    load();
  };

  const downloadTemplate = () => {
    const blob = new Blob(["\uFEFF" + CSV_TEMPLATE], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "plantilla-catalogo-ebia.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <input className={cn(fieldClass, "pl-8")} placeholder="Buscar por código, nombre o línea" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar productos" />
        </div>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Ver inactivos
        </label>
        {canEditSettings && (
          <>
            <Button variant="outline" onClick={downloadTemplate}>
              <Download className="size-4" aria-hidden /> Plantilla CSV
            </Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload className="size-4" aria-hidden /> Cargar CSV
            </Button>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            <Button onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden /> Producto
            </Button>
          </>
        )}
      </div>

      {error && <ErrorNote text={error} />}
      {rows === null && !error && <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>}
      {rows !== null && shown.length === 0 && (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          {rows.length === 0
            ? "El catálogo está vacío. Agrega productos uno a uno o carga la lista de precios en CSV (descarga la plantilla para ver el formato)."
            : "Ningún producto coincide con la búsqueda."}
        </p>
      )}
      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Código</th>
                <th className="px-3 py-2 font-medium">Producto</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">Línea</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Unidad</th>
                <th className="px-3 py-2 text-right font-medium">Precio</th>
                {canEditSettings && <th className="w-10 px-3 py-2" />}
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} className={cn("border-t", !p.active && "opacity-50")}>
                  <td className="px-3 py-2 text-muted-foreground">{p.code}</td>
                  <td className="px-3 py-2">
                    <div>{p.name}</div>
                    {p.description && <div className="max-w-md truncate text-xs text-muted-foreground">{p.description}</div>}
                    {p.images?.length > 0 && <div className="text-xs text-muted-foreground">{p.images.length} {p.images.length === 1 ? "imagen" : "imágenes"}</div>}
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">{p.line}</td>
                  <td className="hidden px-3 py-2 sm:table-cell">{p.unit}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(p.price)}</td>
                  {canEditSettings && (
                    <td className="px-3 py-2">
                      <Button variant="ghost" size="sm" aria-label={`Editar ${p.code}`} onClick={() => setEditing(p)}>
                        <Pencil className="size-4" aria-hidden />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <SettingsCard />

      <ProductDialog product={editing} onClose={() => setEditing(null)} onSaved={load} />

      <Dialog open={!!preview} onOpenChange={(v) => !v && setPreview(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Revisar carga de catálogo</DialogTitle>
            <DialogDescription>
              {preview?.rows.length ?? 0} productos listos. Los códigos que ya existen se actualizan con el nuevo nombre y precio.
            </DialogDescription>
          </DialogHeader>
          {!!preview?.errors.length && (
            <div className="max-h-32 overflow-y-auto rounded-lg border border-amber-500/40 bg-amber-500/5 p-2 text-xs">
              {preview.errors.map((e) => (
                <div key={e}>{e}</div>
              ))}
            </div>
          )}
          <div className="max-h-72 overflow-y-auto rounded-lg border text-sm">
            <table className="w-full">
              <tbody>
                {preview?.rows.slice(0, 100).map((r) => (
                  <tr key={r.code} className="border-t first:border-t-0">
                    <td className="px-2 py-1 text-muted-foreground">{r.code}</td>
                    <td className="px-2 py-1">{r.name}</td>
                    <td className="px-2 py-1 text-xs text-muted-foreground">{r.line}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{money(r.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(preview?.rows.length ?? 0) > 100 && <p className="p-2 text-center text-xs text-muted-foreground">… y {(preview?.rows.length ?? 0) - 100} más</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>Cancelar</Button>
            <Button disabled={!preview?.rows.length} onClick={importRows}>Cargar {preview?.rows.length ?? 0} productos</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ProductDialog({ product, onClose, onSaved }: { product: Product | "new" | null; onClose: () => void; onSaved: () => void }) {
  const { accountId } = useAuth();
  const [form, setForm] = useState({ code: "", name: "", description: "", line: "", unit: "unidad", price: "0", active: true });
  const [saving, setSaving] = useState(false);
  // Pictures: kept storage paths, new local files (with preview), removed paths.
  const [kept, setKept] = useState<string[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<{ key: string; blob: Blob; preview: string }[]>([]);
  const [dropped, setDropped] = useState<string[]>([]);
  const imgRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!product) return;
    const p = product === "new" ? null : product;
    const paths = p?.images ?? [];
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog reset on open
    setKept(paths);
    setAdded([]);
    setDropped([]);
    setUrls({});
    signedUrls(paths).then(setUrls);
     
    setForm({
      code: p?.code ?? "",
      name: p?.name ?? "",
      description: p?.description ?? "",
      line: p?.line ?? "",
      unit: p?.unit ?? "unidad",
      price: String(p?.price ?? 0),
      active: p?.active ?? true,
    });
  }, [product]);

  const save = async () => {
    if (!accountId || !product) return;
    const price = Number(form.price);
    if (!form.code.trim() || !form.name.trim() || !(price >= 0)) return toast.error("Código, nombre y precio son obligatorios.");
    setSaving(true);
    const id = product === "new" ? crypto.randomUUID() : product.id;
    const uploaded: string[] = [];
    try {
      for (const a of added) {
        uploaded.push(await uploadMedia(`${accountId}/products/${id}/${crypto.randomUUID()}.${a.blob.type === "image/png" ? "png" : "jpg"}`, a.blob));
      }
    } catch {
      await removeMedia(uploaded);
      setSaving(false);
      return toast.error("No se pudieron subir las imágenes. Inténtalo de nuevo.");
    }
    const row = {
      id,
      images: [...kept, ...uploaded],
      account_id: accountId,
      code: form.code.trim(),
      name: form.name.trim(),
      description: form.description.trim() || null,
      line: form.line.trim() || null,
      unit: form.unit.trim() || "unidad",
      price: Math.round(price * 100) / 100,
      active: form.active,
    };
    const db = createClient();
    const { error } = product === "new" ? await db.from("ops_products").insert(row) : await db.from("ops_products").update(row).eq("id", product.id);
    setSaving(false);
    if (error) {
      await removeMedia(uploaded);
      return toast.error(error.code === "23505" ? "Ya existe un producto con ese código." : "No se pudo guardar el producto.");
    }
    await removeMedia(dropped);
    added.forEach((a) => URL.revokeObjectURL(a.preview));
    toast.success("Producto guardado");
    onClose();
    onSaved();
  };

  return (
    <Dialog open={!!product} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{product === "new" ? "Nuevo producto" : "Editar producto"}</DialogTitle>
          <DialogDescription>Los cambios de precio no alteran cotizaciones ya creadas.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Código *">
            <input className={fieldClass} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </Field>
          <Field label="Nombre *" className="sm:col-span-2">
            <input className={fieldClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Descripción (sale en la cotización)" className="sm:col-span-3">
            <Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field label="Línea">
            <input className={fieldClass} list="ebia-lines" value={form.line} onChange={(e) => setForm({ ...form, line: e.target.value })} />
            <datalist id="ebia-lines">
              {["RX humano", "RX veterinario", "ASTRA PACS", "Medios de contraste", "Mantenimiento"].map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
          </Field>
          <Field label="Unidad">
            <input className={fieldClass} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
          </Field>
          <Field label="Precio sin IVA (USD) *">
            <input type="number" min="0" step="0.01" className={fieldClass} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </Field>
          <div className="space-y-2 sm:col-span-3">
            <span className="text-xs font-medium text-muted-foreground">
              Imágenes del equipo (hasta {MAX_PRODUCT_IMAGES}; en la cotización salen las 3 primeras)
            </span>
            {isAstra(form.line, form.name) && (
              <p className="text-xs text-muted-foreground">Los productos ASTRA no llevan imágenes en la cotización.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {kept.map((path) => (
                <Thumb key={path} src={urls[path]} onRemove={() => { setKept((k) => k.filter((x) => x !== path)); setDropped((d) => [...d, path]); }} />
              ))}
              {added.map((a) => (
                <Thumb key={a.key} src={a.preview} onRemove={() => { URL.revokeObjectURL(a.preview); setAdded((x) => x.filter((y) => y.key !== a.key)); }} />
              ))}
              {kept.length + added.length < MAX_PRODUCT_IMAGES && (
                <button
                  type="button"
                  onClick={() => imgRef.current?.click()}
                  className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground hover:bg-muted"
                >
                  <ImagePlus className="size-5" aria-hidden /> Subir
                </button>
              )}
              <input
                ref={imgRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={async (e) => {
                  const files = Array.from(e.target.files ?? []).slice(0, MAX_PRODUCT_IMAGES - kept.length - added.length);
                  e.target.value = "";
                  for (const f of files) {
                    try {
                      const blob = await prepareImage(f);
                      setAdded((x) => [...x, { key: crypto.randomUUID(), blob, preview: URL.createObjectURL(blob) }]);
                    } catch {
                      toast.error(`No se pudo leer ${f.name}. Usa JPG, PNG o WebP.`);
                    }
                  }
                }}
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-3">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Activo (aparece al cotizar)
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={saving} onClick={save}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Thumb({ src, onRemove }: { src?: string; onRemove: () => void }) {
  return (
    <div className="relative size-20 overflow-hidden rounded-lg border bg-muted">
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- signed storage URL / local preview
        <img src={src} alt="" className="size-full object-cover" />
      )}
      <button
        type="button"
        aria-label="Quitar imagen"
        onClick={onRemove}
        className="absolute right-1 top-1 rounded-full bg-background/90 p-0.5 shadow hover:bg-background"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function LogoField({ value, disabled, onChange }: { value: string | null; disabled: boolean; onChange: (v: string | null) => void }) {
  const { accountId } = useAuth();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!value) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- preview follows the stored path
      setUrl(null);
      return;
    }
    signedUrls([value]).then((m) => setUrl(m[value] ?? null));
  }, [value]);
  return (
    <div className="space-y-1 sm:col-span-2">
      <span className="text-xs font-medium text-muted-foreground">Logo de la cotización</span>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-14 w-40 items-center justify-center rounded-lg border bg-white p-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URL or bundled asset */}
          <img src={url ?? "/brand/ebia-logo.png"} alt="Logo actual" className="max-h-full max-w-full object-contain" />
        </div>
        {!disabled && (
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => ref.current?.click()}>
              {busy ? "Subiendo…" : "Cambiar logo"}
            </Button>
            {value && (
              <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
                Usar el logo oficial
              </Button>
            )}
            <input
              ref={ref}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f || !accountId) return;
                setBusy(true);
                try {
                  const blob = await prepareImage(f, 1200, true);
                  onChange(await uploadMedia(`${accountId}/brand/${crypto.randomUUID()}.png`, blob));
                  toast.success("Logo listo. Pulsa «Guardar condiciones» para usarlo.");
                } catch {
                  toast.error("No se pudo subir el logo.");
                }
                setBusy(false);
              }}
            />
          </>
        )}
      </div>
      <span className="block text-xs text-muted-foreground">Por defecto se usa el logo oficial de EBIA (Experts in Bioimaging).</span>
    </div>
  );
}

function SettingsCard() {
  const { accountId, canEditSettings } = useAuth();
  const [s, setS] = useState<QuoteSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!accountId) return;
    loadSettings(accountId).then((v) => {
      setS(v);
      setLoaded(true);
    });
  }, [accountId]);

  const save = async () => {
    if (!accountId) return;
    setSaving(true);
    const { error } = await createClient()
      .from("ops_quote_settings")
      .upsert({
        account_id: accountId,
        validity_days: Math.min(365, Math.max(1, Math.round(Number(s.validity_days) || 30))),
        iva_rate: Math.min(100, Math.max(0, Number(s.iva_rate) || 0)),
        payment_terms: s.payment_terms?.trim() || null,
        delivery_terms: s.delivery_terms?.trim() || null,
        warranty_terms: s.warranty_terms?.trim() || null,
        import_note: s.import_note?.trim() || null,
        whatsapp_template: s.whatsapp_template?.trim() || null,
        logo_path: s.logo_path || null,
        updated_at: new Date().toISOString(),
      });
    setSaving(false);
    if (error) return toast.error("No se pudieron guardar las condiciones.");
    toast.success("Condiciones por defecto guardadas");
  };

  const ro = !canEditSettings;
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div>
        <h3 className="font-semibold">Condiciones por defecto</h3>
        <p className="text-sm text-muted-foreground">Se copian a cada cotización nueva; el asesor puede ajustarlas en cada una.</p>
      </div>
      {!loaded ? (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Validez de la oferta (días)">
            <input type="number" min="1" max="365" className={fieldClass} disabled={ro} value={s.validity_days} onChange={(e) => setS({ ...s, validity_days: Number(e.target.value) })} />
          </Field>
          <Field label="IVA (%)">
            <input type="number" min="0" max="100" step="0.01" className={fieldClass} disabled={ro} value={s.iva_rate} onChange={(e) => setS({ ...s, iva_rate: Number(e.target.value) })} />
          </Field>
          <Field label="Forma de pago">
            <Textarea rows={2} disabled={ro} placeholder="Ej.: 50 % de anticipo y 50 % contra entrega" value={s.payment_terms ?? ""} onChange={(e) => setS({ ...s, payment_terms: e.target.value })} />
          </Field>
          <Field label="Tiempo de entrega">
            <Textarea rows={2} disabled={ro} placeholder="Ej.: 60 a 90 días después del anticipo" value={s.delivery_terms ?? ""} onChange={(e) => setS({ ...s, delivery_terms: e.target.value })} />
          </Field>
          <Field label="Garantía">
            <Textarea rows={2} disabled={ro} placeholder="Ej.: 12 meses en partes y mano de obra" value={s.warranty_terms ?? ""} onChange={(e) => setS({ ...s, warranty_terms: e.target.value })} />
          </Field>
          <Field label="Plantilla de WhatsApp para avisar fuera de las 24 h (opcional)">
            <input className={fieldClass} disabled={ro} placeholder="Nombre exacto de la plantilla aprobada en Meta" value={s.whatsapp_template ?? ""} onChange={(e) => setS({ ...s, whatsapp_template: e.target.value })} />
            <span className="block text-xs text-muted-foreground">Recibe dos variables: nombre del cliente y número de cotización.</span>
          </Field>
          <LogoField value={s.logo_path ?? null} disabled={ro} onChange={(v) => setS({ ...s, logo_path: v })} />
          <Field label="Nota de importación" className="sm:col-span-2">
            <Textarea rows={3} disabled={ro} value={s.import_note ?? ""} onChange={(e) => setS({ ...s, import_note: e.target.value })} />
          </Field>
          {canEditSettings && (
            <div className="sm:col-span-2">
              <Button disabled={saving} onClick={save}>Guardar condiciones</Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
