"use client";

import { FvBrandGate } from "@/components/fv/ui";
import { TrainingsModule } from "@/components/sg/trainings-module";

export default function Page() {
  return (
    <FvBrandGate>
      <TrainingsModule system="tv" />
    </FvBrandGate>
  );
}
