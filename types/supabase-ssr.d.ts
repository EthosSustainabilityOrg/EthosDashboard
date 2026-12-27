declare module '@supabase/ssr' {
  import type { SupabaseClient } from '@supabase/supabase-js';

  type CookieOptions = {
    cookies: {
      getAll(): { name: string; value: string }[];
      setAll(cookies: { name: string; value: string; options?: object }[]): void;
    };
  };

  export function createBrowserClient(url: string, key: string): SupabaseClient;
  export function createServerClient(
    url: string,
    key: string,
    options: CookieOptions,
  ): SupabaseClient;
}
