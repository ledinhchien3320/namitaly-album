import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

type Role = "admin" | "staff" | "pending" | null;
type AuthState = { session: Session | null; role: Role; loading: boolean; refresh: () => Promise<void> };

const Ctx = createContext<AuthState>({ session: null, role: null, loading: true, refresh: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role>(null);
  const [loading, setLoading] = useState(true);

  const loadRole = async (s: Session | null) => {
    if (!s) { setRole(null); return; }
    const { data } = await supabase.from("staff").select("role").eq("user_id", s.user.id).maybeSingle();
    setRole((data?.role as Role) ?? "pending");
  };

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadRole(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      void loadRole(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return (
    <Ctx.Provider value={{ session, role, loading, refresh: () => loadRole(session) }}>{children}</Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);
