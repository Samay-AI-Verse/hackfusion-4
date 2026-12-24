"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import {
  api,
  getStoredRefreshToken,
  getStoredToken,
  setStoredRefreshToken,
  setStoredToken,
} from "@/lib/api";
import type { UserProfile } from "@/types/api";

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  setSession: (token: string, user: UserProfile, refreshToken?: string | null) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  setSession: () => {},
  logout: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api
      .me()
      .then((u) => setUser(u))
      .catch(() => {
        setStoredToken(null);
        setStoredRefreshToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const setSession = (token: string, nextUser: UserProfile, refreshToken?: string | null) => {
    setStoredToken(token);
    setStoredRefreshToken(refreshToken ?? null);
    setUser(nextUser);
  };

  const logout = () => {
    const refreshToken = getStoredRefreshToken();
    if (refreshToken) {
      api.logout(refreshToken).catch((error: unknown) => {
        console.error("Could not revoke the server session during logout.", error);
      });
    }
    setStoredToken(null);
    setStoredRefreshToken(null);
    window.sessionStorage.removeItem("samadhan_pending_google_registration");
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, setSession, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
