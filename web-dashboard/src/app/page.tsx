"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { AuthPortal } from "@/components/AuthPortal";

function routeForRole(role: string): string {
  if (role === "ADMIN") return "/admin";
  if (role === "DEPARTMENT") return "/department";
  if (role === "OFFICER") return "/officer/queue";
  return "/citizen";
}

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (user) {
      router.replace(routeForRole(user.role));
    }
  }, [user, loading, router]);

  if (loading || user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f4f6f9] text-sm text-[#6e7682]">
        Loading JanSparsh...
      </div>
    );
  }

  return <AuthPortal />;
}
