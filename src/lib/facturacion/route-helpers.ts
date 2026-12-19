import { NextResponse } from "next/server";
import { EmitError } from "./emit";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function emitErrorResponse(err: unknown, tag: string) {
  if (err instanceof EmitError) {
    return NextResponse.json({ error: err.message, details: err.details }, { status: err.status });
  }
  console.error(`[facturacion/${tag}]`, err);
  return NextResponse.json({ error: "Ocurrió un error inesperado con la factura." }, { status: 500 });
}
