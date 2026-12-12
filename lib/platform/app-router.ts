import { useRouter } from 'expo-router';

type AppHref = string | { pathname: string; params?: Record<string, string | number | undefined> };
type AppRouter = { push: (href: AppHref) => void; replace: (href: AppHref) => void; setParams: (params: Record<string, string | number | undefined>) => void; back: () => void };

/** Keeps router calls typed while Expo Router refreshes its generated route map. */
export function useAppRouter(): AppRouter {
  return useRouter() as unknown as AppRouter;
}
