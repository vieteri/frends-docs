"use client";

import { RequireAuth } from "@/components/RequireAuth";
import { SpacesPanel } from "@/components/SpacesPanel";

/** Client spaces: create, switch, rename and delete. The header's space switcher links here. */
export default function SpacesPage() {
  return (
    <RequireAuth>
      <SpacesPanel />
    </RequireAuth>
  );
}
