import { FirmarContrato } from "@/components/contratos/firmar";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { ISSUER } from "@/lib/cotizaciones/pdf";
import { roundByToken } from "@/lib/contratos/firma";
import { ecuadorTime } from "@/lib/contratos/firma-model";

/** Public page of the client's link: read the contract and sign it. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const round = await roundByToken(supabaseAdmin(), token);
  const contact = (
    <p className="mt-8 border-t pt-4 text-xs text-muted-foreground">
      {ISSUER.name}, RUC {ISSUER.ruc}. ¿Dudas? {ISSUER.email} o {ISSUER.phone}.
    </p>
  );
  const brand = <div className="mb-6 text-3xl font-bold text-[#6516F7]">ebia</div>;
  if (!round || round.expired) {
    return (
      <>
        {brand}
        <h1 className="text-xl font-bold">Este enlace ya no está disponible</h1>
        <p className="mt-2 text-sm text-muted-foreground">Caducó o fue reemplazado por otro. Pide a EBIA que te envíe el enlace vigente.</p>
        {contact}
      </>
    );
  }
  const { row, contract } = round;
  return (
    <>
      {brand}
      <FirmarContrato
        token={token}
        number={contract.number}
        client={contract.client_name}
        title={contract.title}
        issuer={`${row.issuer_name}, ${ecuadorTime(row.issuer_signed_at)}`}
        rep={contract.client_legal_rep ?? ""}
        repTitle={contract.client_rep_title ?? ""}
        email={row.sent_to?.includes("@") ? row.sent_to : ""}
        signed={row.status === "completada" ? { name: row.client_name ?? contract.client_name, when: row.client_signed_at ? ecuadorTime(row.client_signed_at) : "" } : null}
      />
      {contact}
    </>
  );
}
