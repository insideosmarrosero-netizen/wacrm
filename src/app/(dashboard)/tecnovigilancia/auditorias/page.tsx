"use client";

import { FvBrandGate } from "@/components/fv/ui";
import { AuditsModule } from "@/components/sg/audits-module";

export default function Page() {
  return (
    <FvBrandGate>
      <AuditsModule system="tv" />
    </FvBrandGate>
  );
}
