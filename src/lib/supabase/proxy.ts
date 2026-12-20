import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { publicUrl } from "@/lib/public-origin";

const PUBLIC_PATHS = ["/", "/a", "/c", "/f", "/register", "/api/cron", "/api/accounts", "/api/dev", "/api/version", "/login", "/auth", "/forgot-password", "/reset-password", "/manifest.webmanifest", "/sw.js", "/offline", "/icons"];

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => supabaseResponse.cookies.set(name, value, options));
        },
      },
    },
  );

  // Refreshes the session cookie when needed. Do not add logic between the client creation and this call.
  // Verifies the JWT locally with the cached signing keys and refreshes the cookie when needed.
  const { data, error } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;

  const { pathname, search } = request.nextUrl;
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || (p !== "/" && pathname.startsWith(p + "/")));

  // A redirect keeps any refreshed session cookies (otherwise the new tokens are lost and the next
  // request signs the user out).
  const redirectTo = (path: string) => {
    const res = NextResponse.redirect(publicUrl(request, path));
    for (const c of supabaseResponse.cookies.getAll()) res.cookies.set(c);
    return res;
  };

  if (!user && !isPublic) {
    // Only a session that is really gone (no cookie, or the Auth server refused the token) goes to
    // the sign in page. A passing failure (the Auth server or network briefly unreachable while
    // refreshing) lets the request through instead of signing an active user out; the page itself
    // asks again.
    const hasAuthCookie = request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
    const passing = !!error && hasAuthCookie && !isAuthRefusal(error);
    if (!passing) return redirectTo(`/login?next=${encodeURIComponent(pathname + search)}`);
  }

  if (user && pathname === "/login") {
    return redirectTo("/dashboard");
  }

  return supabaseResponse;
}

/** The Auth server said no (expired or revoked session), as opposed to a network or server failure. */
function isAuthRefusal(error: { name?: string; status?: number; code?: string; message?: string }): boolean {
  if (error.name === "AuthSessionMissingError") return true;
  if (error.status && error.status >= 400 && error.status < 500) return true;
  return /refresh[_ ]token|session[_ ]not[_ ]found|invalid jwt|jwt expired/i.test(`${error.code ?? ""} ${error.message ?? ""}`);
}
