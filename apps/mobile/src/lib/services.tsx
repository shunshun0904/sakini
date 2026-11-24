import type { Session } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createAppApi, type AppApi } from "./api";
import type { AppConfig } from "./env";
import { createAppSupabase, refreshWhileActive, type AppSupabase } from "./supabase";

/** アプリ全体で使うもの（設定、Supabase、利用者向けAPI） */
export type AppServices = {
  config: AppConfig;
  supabase: AppSupabase;
  api: AppApi;
};

export function createServices(config: AppConfig): AppServices {
  const supabase = createAppSupabase(config);
  return { config, supabase, api: createAppApi(config, supabase) };
}

type SessionState = { session: Session | null; loading: boolean };

const ServicesContext = createContext<AppServices | null>(null);
const SessionContext = createContext<SessionState>({ session: null, loading: true });

/** ログインの状態を見張る。保存してあるセッションを読み終えるまでは loading */
export function AppProvider({
  services,
  children,
}: {
  services: AppServices;
  children: ReactNode;
}) {
  const [state, setState] = useState<SessionState>({ session: null, loading: true });

  useEffect(() => {
    let active = true;
    const { supabase } = services;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) setState({ session: data.session, loading: false });
      })
      .catch(() => {
        if (active) setState({ session: null, loading: false });
      });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setState({ session, loading: false });
    });
    const stopRefreshing = refreshWhileActive(supabase);
    return () => {
      active = false;
      data.subscription.unsubscribe();
      stopRefreshing();
    };
  }, [services]);

  return (
    <ServicesContext.Provider value={services}>
      <SessionContext.Provider value={state}>{children}</SessionContext.Provider>
    </ServicesContext.Provider>
  );
}

export function useServices(): AppServices {
  const services = useContext(ServicesContext);
  if (!services) throw new Error("AppProvider の外では使えません");
  return services;
}

export function useSession(): SessionState {
  return useContext(SessionContext);
}
