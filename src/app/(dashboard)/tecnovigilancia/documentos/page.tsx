"use client";

import { FvBrandGate } from "@/components/fv/ui";
import { DocumentsModule } from "@/components/sg/documents-module";

export default function Page() {
  return (
    <FvBrandGate>
      <DocumentsModule system="tv" />
    </FvBrandGate>
  );
}
