"use client";

import { FvBrandGate } from "@/components/fv/ui";
import { OrgModule } from "@/components/sg/org-module";

export default function Page() {
  return (
    <FvBrandGate>
      <OrgModule system="fv" />
    </FvBrandGate>
  );
}
