"use client";

import { useParams } from "next/navigation";
import { CitizenWorkspace } from "@/components/CitizenWorkspace";

export default function CitizenGrievanceDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  return <CitizenWorkspace initialGrievanceId={id} />;
}
