import { OAuth2Client } from "google-auth-library";

const VALID_GOOGLE_ISSUERS = new Set([
  "accounts.google.com",
  "https://accounts.google.com",
]);

let cachedClient = null;
let cachedClientId = "";

export const getGoogleOAuthClient = () => {
  const clientId = process.env.GOOGLE_CLIENT_ID;

  if (!clientId) {
    const error = new Error("Google OAuth is not configured");
    error.statusCode = 503;
    throw error;
  }

  if (!cachedClient || cachedClientId !== clientId) {
    cachedClient = new OAuth2Client(clientId);
    cachedClientId = clientId;
  }

  return { client: cachedClient, clientId };
};

export const verifyGoogleIdToken = async (idToken) => {
  if (typeof idToken !== "string" || !idToken.trim()) {
    const error = new Error("Google ID token is required");
    error.statusCode = 400;
    throw error;
  }

  const { client, clientId } = getGoogleOAuthClient();

  let ticket;
  try {
    ticket = await client.verifyIdToken({
      idToken: idToken.trim(),
      audience: clientId,
    });
  } catch (verificationError) {
    console.error("[Google OAuth] Verification diagnostics:", {
      error: verificationError.message,
      configuredClientIdLength: clientId.length,
      configuredClientIdSuffix: clientId.slice(-30),
      configuredClientIdPrefix: clientId.slice(0, 12),
    });

    const error = new Error("Invalid or expired Google credential");
    error.statusCode = 401;
    throw error;
  }

  const payload = ticket?.getPayload();

  if (!payload) {
    const error = new Error("Invalid Google token payload");
    error.statusCode = 401;
    throw error;
  }

  if (payload.aud !== clientId) {
    const error = new Error("Invalid Google token audience");
    error.statusCode = 401;
    throw error;
  }

  if (!VALID_GOOGLE_ISSUERS.has(payload.iss)) {
    const error = new Error("Invalid Google token issuer");
    error.statusCode = 401;
    throw error;
  }

  if (typeof payload.sub !== "string" || !payload.sub.trim()) {
    const error = new Error("Google account subject is missing");
    error.statusCode = 401;
    throw error;
  }

  if (typeof payload.email !== "string" || !payload.email.trim()) {
    const error = new Error("Google account email is missing");
    error.statusCode = 401;
    throw error;
  }

  if (payload.email_verified !== true) {
    const error = new Error(
      "Your Google account email address must be verified",
    );
    error.statusCode = 403;
    throw error;
  }

  return {
    googleId: payload.sub.trim(),
    email: payload.email.trim().toLowerCase(),
    emailVerified: true,
    name: typeof payload.name === "string" ? payload.name.trim() : "",
    hostedDomain: typeof payload.hd === "string" ? payload.hd : null,
  };
};
