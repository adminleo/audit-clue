/** Passkeys (WebAuthn) as first factor, via @simplewebauthn/server. Challenges and credentials live in AuthStore. */
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthStore } from "./store.ts";

export type RelyingParty = { rpID: string; origin: string; rpName: string };

/** `AUTH_RP_ID` / `AUTH_ORIGIN`; defaults fit `bun run dev` (web on localhost:5173). */
export function relyingPartyFromEnv(env: Record<string, string | undefined>): RelyingParty {
  const origin = env.AUTH_ORIGIN ?? "http://localhost:5173";
  return { rpID: env.AUTH_RP_ID ?? new URL(origin).hostname, origin, rpName: "Audit Clue" };
}

export class Passkeys {
  constructor(
    private readonly store: AuthStore,
    private readonly rp: RelyingParty,
  ) {}

  async registrationOptions(user: { user_id: string; email: string; name: string }) {
    const options = await generateRegistrationOptions({
      rpName: this.rp.rpName,
      rpID: this.rp.rpID,
      userName: user.email,
      userDisplayName: user.name,
      userID: new TextEncoder().encode(user.user_id),
      attestationType: "none",
      excludeCredentials: this.store.passkeys(user.user_id).map((p) => ({
        id: p.credential_id,
        transports: JSON.parse(p.transports) as string[],
      })),
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    return { options, ticket: this.store.saveWebauthnChallenge("register", options.challenge, user.user_id) };
  }

  /** Stores the new credential for the user who asked for the options. */
  async register(userId: string, ticket: string, response: RegistrationResponseJSON) {
    const credential = await this.verifyRegistration(userId, ticket, response);
    this.store.addPasskey({ userId, ...credential });
    return credential.credentialId;
  }

  /** Checks a registration without storing it (a signup stores it once the account row exists). */
  async verifyRegistration(userId: string, ticket: string, response: RegistrationResponseJSON) {
    const saved = this.store.takeWebauthnChallenge(ticket, "register");
    if (!saved || saved.user_id !== userId) throw new Error("registration expired, try again");
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: saved.challenge,
      expectedOrigin: this.rp.origin,
      expectedRPID: this.rp.rpID,
    });
    if (!result.verified) throw new Error("passkey not verified");
    const { credential } = result.registrationInfo;
    if (this.store.passkey(credential.id)) throw new Error("this passkey is already registered");
    return {
      credentialId: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? response.response.transports ?? [],
    };
  }

  /** Discoverable login: no email needed, the authenticator offers the user's passkey. */
  async loginOptions() {
    const options = await generateAuthenticationOptions({ rpID: this.rp.rpID, userVerification: "preferred" });
    return { options, ticket: this.store.saveWebauthnChallenge("login", options.challenge, null) };
  }

  /** The user ID behind a valid assertion; rejects unknown credentials and counters that went backwards. */
  async login(ticket: string, response: AuthenticationResponseJSON): Promise<string> {
    const saved = this.store.takeWebauthnChallenge(ticket, "login");
    if (!saved) throw new Error("login expired, try again");
    const key = this.store.passkey(response.id);
    if (!key) throw new Error("unknown passkey");
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: saved.challenge,
      expectedOrigin: this.rp.origin,
      expectedRPID: this.rp.rpID,
      credential: {
        id: key.credential_id,
        publicKey: new Uint8Array(key.public_key),
        counter: key.counter,
        transports: JSON.parse(key.transports) as string[],
      },
    });
    if (!result.verified) throw new Error("passkey not verified");
    this.store.touchPasskey(key.credential_id, result.authenticationInfo.newCounter);
    return key.user_id;
  }
}
