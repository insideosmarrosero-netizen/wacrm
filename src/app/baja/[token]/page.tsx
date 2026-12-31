import { Baja } from "@/components/workcare/baja";

/** Public page of the opt-out link. Opening it changes nothing: the button does. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <Baja token={(await params).token} />;
}
