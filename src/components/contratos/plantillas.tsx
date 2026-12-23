'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileCog } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import { loadContractSettings } from '@/lib/contratos/client';
import {
  DEFAULT_CONTRACT_SETTINGS,
  PLACEHOLDERS,
  templateApproval,
  type ContractSettings,
} from '@/lib/contratos/model';
import {
  fieldClass,
  fmtDate,
  memberName,
  useMembers,
} from '@/components/operaciones/shared';

/**
 * The standard clause templates. The owner edits them, who signs for EBIA and
 * what needs approval; the legal reviewer approves each template before it can
 * be used. Everyone else can read them.
 */
export function TemplatesButton() {
  const { accountId, user, isOwner } = useAuth();
  const members = useMembers();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<ContractSettings>(DEFAULT_CONTRACT_SETTINGS);
  const [tab, setTab] = useState<'mantenimiento' | 'venta'>('mantenimiento');
  const [saving, setSaving] = useState(false);

  const [saved, setSaved] = useState<ContractSettings>(
    DEFAULT_CONTRACT_SETTINGS
  );
  const reload = useCallback(async () => {
    if (!accountId) return;
    const x = await loadContractSettings(accountId);
    setS(x);
    setSaved(x);
  }, [accountId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load on open
    if (open) reload();
  }, [open, reload]);
  const isReviewer = !!user?.id && s.legal_reviewer_id === user.id;
  const approval = templateApproval(saved, tab);
  const textChanged =
    (tab === 'venta' ? s.sale_template : s.maintenance_template) !==
    (tab === 'venta' ? saved.sale_template : saved.maintenance_template);

  const approve = async () => {
    if (!accountId) return;
    if (
      !window.confirm(
        '¿Apruebas esta plantilla para generar contratos? Quedará registrado con tu nombre y la fecha.'
      )
    )
      return;
    const { error } = await createClient().rpc('approve_contract_template', {
      p_account: accountId,
      p_kind: tab,
    });
    if (error)
      return toast.error(error.message || 'No se pudo aprobar la plantilla.');
    toast.success('Plantilla aprobada.');
    reload();
  };

  const save = async () => {
    if (!accountId) return;
    setSaving(true);
    const { error } = await createClient()
      .from('ops_contract_settings')
      .upsert({
        account_id: accountId,
        maintenance_template: s.maintenance_template?.trim() || null,
        sale_template: s.sale_template?.trim() || null,
        issuer_signer: s.issuer_signer?.trim() || null,
        issuer_signer_title: s.issuer_signer_title?.trim() || null,
        sale_approval_threshold: Math.max(
          0,
          Number(s.sale_approval_threshold) || 0
        ),
        maintenance_needs_approval: s.maintenance_needs_approval,
        legal_reviewer_id: s.legal_reviewer_id || null,
        updated_at: new Date().toISOString(),
      });
    setSaving(false);
    if (error) return toast.error('No se pudieron guardar las plantillas.');
    toast.success(
      'Guardado. Una plantilla cambiada vuelve a necesitar la aprobación del revisor legal.'
    );
    setOpen(false);
  };

  const key = tab === 'venta' ? 'sale_template' : 'maintenance_template';
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileCog className="size-4" aria-hidden /> Plantillas
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Plantillas de contrato</DialogTitle>
            <DialogDescription>
              Cada contrato nuevo copia la plantilla de su tipo; los cambios
              aquí no tocan contratos ya creados.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-1.5">
            {(['mantenimiento', 'venta'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`rounded-full border px-3 py-1 text-xs ${tab === k ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
              >
                {k === 'venta' ? 'Venta de equipos' : 'Mantenimiento'}
              </button>
            ))}
          </div>
          <div
            className={`rounded-lg border p-2 text-xs ${approval.at && !textChanged ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-amber-500/40 bg-amber-500/5'}`}
          >
            {approval.at && !textChanged
              ? `Aprobada por ${memberName(members, approval.by) || 'el revisor legal'} el ${fmtDate(approval.at, true)}.`
              : textChanged
                ? 'Cambiaste el texto: al guardar, la plantilla necesitará otra vez la aprobación del revisor legal.'
                : 'Pendiente de la aprobación del revisor legal: no se pueden crear contratos con esta plantilla hasta que la apruebe.'}
            {isReviewer && !textChanged && !approval.at && (
              <Button size="sm" className="ml-2" onClick={approve}>
                Aprobar plantilla
              </Button>
            )}
          </div>
          <Textarea
            rows={18}
            className="font-mono text-xs"
            readOnly={!isOwner}
            aria-label="Texto de la plantilla"
            value={s[key] ?? ''}
            onChange={(e) => setS({ ...s, [key]: e.target.value })}
          />
          <details className="text-muted-foreground text-xs">
            <summary className="cursor-pointer">
              Cómo se escribe la plantilla
            </summary>
            <p className="mt-2">
              «## » inicia una cláusula, «### » un subtítulo, «- » una viñeta y
              «| a | b |» una fila de tabla. Estos campos se llenan solos:
            </p>
            <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
              {PLACEHOLDERS.map((p) => (
                <li key={p.key}>
                  <code>{`{{${p.key}}}`}</code> {p.label}
                </li>
              ))}
            </ul>
          </details>
          {isOwner && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm sm:col-span-2">
                <span className="text-muted-foreground text-xs">
                  Revisor legal (aprueba cada plantilla nueva o cambiada)
                </span>
                <select
                  className={fieldClass}
                  value={s.legal_reviewer_id ?? ''}
                  onChange={(e) =>
                    setS({ ...s, legal_reviewer_id: e.target.value || null })
                  }
                >
                  <option value="">— Sin revisor —</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground text-xs">
                  Firma por EBIA
                </span>
                <input
                  className={fieldClass}
                  value={s.issuer_signer ?? ''}
                  onChange={(e) =>
                    setS({ ...s, issuer_signer: e.target.value })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground text-xs">Cargo</span>
                <input
                  className={fieldClass}
                  value={s.issuer_signer_title ?? ''}
                  onChange={(e) =>
                    setS({ ...s, issuer_signer_title: e.target.value })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground text-xs">
                  Ventas que pasan por tu aprobación, desde (USD sin IVA; 0 =
                  todas)
                </span>
                <input
                  type="number"
                  min="0"
                  step="100"
                  className={fieldClass}
                  value={s.sale_approval_threshold}
                  onChange={(e) =>
                    setS({
                      ...s,
                      sale_approval_threshold: Number(e.target.value),
                    })
                  }
                />
              </label>
              <label className="flex items-center gap-2 self-end text-sm">
                <input
                  type="checkbox"
                  checked={s.maintenance_needs_approval}
                  onChange={(e) =>
                    setS({ ...s, maintenance_needs_approval: e.target.checked })
                  }
                />
                Los contratos de mantenimiento también pasan por tu aprobación
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {isOwner ? 'Cancelar' : 'Cerrar'}
            </Button>
            {isOwner && (
              <Button disabled={saving} onClick={save}>
                Guardar
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
