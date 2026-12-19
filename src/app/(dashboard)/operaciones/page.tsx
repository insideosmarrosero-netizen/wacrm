import { redirect } from "next/navigation";

/** The old tabbed page: each module now has its own menu entry. */
export default function OperacionesPage() {
  redirect("/cartera");
}
