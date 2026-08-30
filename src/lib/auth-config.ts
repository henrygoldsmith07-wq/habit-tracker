/**
 * Auth.js (NextAuth v5) configuration — the app's single source of identity.
 *
 * Two ways in, one account model:
 *
 * - **Google** (`google`): OAuth 2.0 / OIDC. Enabled only when both client
 *   credentials are present, so a deployment without them still builds and
 *   still offers password sign-in rather than crashing on a half-configured
 *   provider.
 * - **Password** (`credentials`): the app's existing scrypt verification,
 *   kept so accounts created before Google sign-in keep working untouched.
 *
 * Because a Credentials provider is in play, Auth.js requires the **JWT**
 * session strategy — a database session strategy silently ignores credential
 * logins. The trade this makes against the opaque-token sessions it replaces
 * is deliberate and worth stating: a JWT cannot be revoked server-side before
 * it expires. `SESSION_MAX_AGE` is therefore kept to 30 days to match the old
 * cookie, and sign-out clears the cookie as before.
 *
 * The JWT carries this app's OWN user id (`token.uid`), not Google's subject.
 * Every habit and check-in is keyed by that id, so identity has exactly one
 * meaning across both providers and linking Google onto an existing account
 * keeps the user's data.
 */
import NextAuth, { type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { authenticate, rateLimited } from "./auth-server";
import { findUserById, upsertGoogleUser } from "./db";

export const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

/** HTTPS-only cookies everywhere except local development. */
const useSecureCookies = process.env.NODE_ENV === "production";

/** Whether Google sign-in is configured; the UI hides the button when false. */
export const googleEnabled = Boolean(
  process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET,
);

const providers: NextAuthConfig["providers"] = [
  Credentials({
    id: "credentials",
    name: "Email and password",
    credentials: { email: {}, password: {} },
    async authorize(raw, request) {
      // Brute-force throttle. This used to sit in the app's own /api/auth/signin
      // route; that route is gone (Auth.js owns the path now), so the limiter
      // has to live here or password guessing would be unmetered.
      const ip =
        request?.headers?.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
      if (rateLimited(ip)) return null;

      const email = typeof raw?.email === "string" ? raw.email : "";
      const password = typeof raw?.password === "string" ? raw.password : "";
      if (!email || !password) return null;
      const user = await authenticate(email, password);
      // Returning null is Auth.js's "rejected"; throwing would surface a
      // server error to a user who merely mistyped their password.
      return user ? { id: user.id, email: user.email } : null;
    },
  }),
];

if (googleEnabled) {
  providers.push(
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      // Only identity is needed — this app never calls a Google API on the
      // user's behalf, so it asks for no refresh token and no extra scope.
      authorization: { params: { scope: "openid email profile", prompt: "select_account" } },
    }),
  );
}

export const authConfig: NextAuthConfig = {
  providers,
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE },
  pages: { signIn: "/" },
  trustHost: true,
  /**
   * These match Auth.js's own defaults. They are written out anyway so the
   * session cookie's security properties are visible and auditable in this
   * repository rather than being an implicit property of a dependency's
   * default — the security self-audit asserts on them.
   */
  cookies: {
    sessionToken: {
      // The __Secure- prefix is only legal on an HTTPS cookie, so it is applied
      // exactly when the Secure attribute is.
      name: useSecureCookies ? "__Secure-authjs.session-token" : "authjs.session-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: useSecureCookies,
      },
    },
  },
  callbacks: {
    /**
     * Gate at the door. An unverified Google address must never be accepted:
     * `upsertGoogleUser` links by email, so honouring an unverified one would
     * let anyone who can create a Google account with someone else's address
     * walk into that person's existing habits.
     */
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return true;
      if (!profile?.email || profile.email_verified !== true) return false;
      return true;
    },

    /**
     * Runs on sign-in (when `account` is set) and on every later token read.
     * The database is touched only on that first call — subsequent requests
     * read the id straight off the token.
     */
    async jwt({ token, user, account, profile }) {
      if (account?.provider === "google" && profile?.email) {
        const row = await upsertGoogleUser({
          sub: profile.sub ?? account.providerAccountId,
          email: profile.email,
          name: typeof profile.name === "string" ? profile.name : null,
          image: typeof profile.picture === "string" ? profile.picture : null,
        });
        token.uid = row.id;
        token.email = row.email;
      } else if (user?.id) {
        token.uid = user.id;
      }
      return token;
    },

    async session({ session, token }) {
      if (session.user && typeof token.uid === "string") {
        session.user.id = token.uid;
      }
      return session;
    },
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);

/**
 * The signed-in user's row, or null. Resolves the JWT's `uid` against the
 * database so a deleted account cannot keep acting on a still-valid token.
 */
export async function sessionUser() {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  return (await findUserById(id)) ?? null;
}
