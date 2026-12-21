"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (user) {
      const dest =
        user.role === "ADMIN" ? "/admin" : user.role === "OFFICER" ? "/officer/queue" : "/citizen";
      router.replace(dest);
      return;
    }
    router.replace("/login");
  }, [user, loading, router]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-white text-sm text-slate-500">
      Loading SamadhanSetu...
    </div>
  );
}
