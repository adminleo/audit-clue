/**
 * Terms + privacy that a signup consents to. The server stores the consent time and CONSENT_VERSION
 * (apps/server/src/auth/store.ts); change both together when this text changes.
 */
import { Link } from "react-router";
import { Brand } from "../components/Brand.tsx";

export const LEGAL_VERSION = "2026-11-28";

export function Legal() {
  return (
    <div className="mx-auto max-w-2xl px-8 py-7 text-[15px] leading-relaxed">
      <Brand />
      <p className="mt-10 text-[13px] text-muted">
        Version {LEGAL_VERSION} · draft for the Big Berlin Hack, to be reviewed before any use beyond the event.
      </p>

      <h1 id="terms" className="mt-2 text-[28px] font-semibold tracking-[-0.025em]">
        Terms of use
      </h1>
      <ul className="mt-4 space-y-2 pl-5">
        <li>Audit Clue is a prototype built for the Cortea audit challenge. It comes without any warranty.</li>
        <li>An admin approves each account and assigns its role. Admins may disable or reject accounts at any time.</li>
        <li>
          Use it only for the challenge data. Do not upload real personal or confidential data from your organisation.
        </li>
        <li>
          Accusations are released by a person and confirmed on that person's phone. Do not share your passkey, password
          or confirmation codes.
        </li>
      </ul>

      <h2 id="privacy" className="mt-10 text-[22px] font-semibold tracking-[-0.025em]">
        Privacy notice
      </h2>
      <ul className="mt-4 space-y-2 pl-5">
        <li>
          We store what you enter when you sign up (name, email, organisation or team, mobile number), the time and
          version of your consent, your passkeys' public keys, and a sign-in log (time, event, email). We store no
          biometric data: your passkey stays on your device.
        </li>
        <li>
          We use your mobile number only to confirm logins and releases. For that, it is passed to Vonage (Verify API).
          If WhatsApp confirmation is switched on, Vonage delivers the message through WhatsApp.
        </li>
        <li>
          The data is used only to run this prototype and is not used to train models. Unfinished signups are deleted
          after one day. A rejected signup stays marked as rejected so it cannot log in. Ask an admin to delete your
          account and data.
        </li>
      </ul>

      <p className="mt-10 text-[14px]">
        <Link to="/signup" className="underline">
          Back to signup
        </Link>
      </p>
    </div>
  );
}
