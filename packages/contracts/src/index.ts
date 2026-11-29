/**
 * Shared contracts. Source of truth for contracts/*.schema.json (`bun run schemas`).
 * See CONTRACTS.md. Changes go through the lead (CONTRACT-ISSUES.md).
 */
import { z } from "zod";
import { WbSendBody } from "./workbench.ts";

const now = () => new Date().toISOString();
const timestamp = () => z.iso.datetime({ offset: true });
const unit = () => z.number().min(0).max(1);

export const DATASETS = ["practice", "final"] as const;
/** `local-<name>`: a company whose ledger, records and documents sit in `data/local-<name>/`; never sent to the API. */
export const LocalDataset = z.string().regex(/^local-[a-z0-9][a-z0-9-]{0,39}$/);
export const Dataset = z.union([z.enum(DATASETS), LocalDataset]);
export const PatternId = z.enum([
  "P0",
  "P1",
  "P2",
  "P3",
  "P4",
  "P5",
  "P6",
  "P7",
  "P8",
  "P9",
  "P10",
  "P11",
  "P12",
  "P13",
  "PX",
]);
export const LeadStatus = z.enum(["open", "suspect", "proven", "cleared"]);
export const Stance = z.enum(["supports", "refutes", "neutral"]);
export const DraftStatus = z.enum(["draft", "ready", "approved", "sent", "rejected", "withdrawn"]);
export const PbcMode = z.enum(["live", "dry_run", "cache_hit", "blocked_budget", "blocked_repeat", "error"]);

export const TX_PATTERN = /^GJ-\d{4}-\d{7}$/;
export const TxId = z.string().regex(TX_PATTERN);

export const Activity = z.object({
  entries_prepared: z.int().default(0),
  entries_approved: z.int().default(0),
  entries_named_in_memo: z.int().default(0),
});

export const Person = z.object({
  person_id: z.string().regex(/^p-\d+$/),
  employee_no: z.string().nullable().default(null),
  name: z.string(),
  title: z.string().nullable().default(null),
  department: z.string().nullable().default(null),
  site: z.string().nullable().default(null),
  manager_id: z.string().nullable().default(null),
  roles: z.array(z.string()).default([]),
  approval_limit: z.string().nullable().default(null),
  activity: Activity.default({ entries_prepared: 0, entries_approved: 0, entries_named_in_memo: 0 }),
});

export const Signal = z.object({
  detector_id: z.string(),
  pattern_id: PatternId,
  summary: z.string(),
  tx_ids: z.array(z.string()).default([]),
  zip_paths: z.array(z.string()).default([]),
  weight: unit(),
  base_rate: unit().describe("Share of comparable people with the same signal"),
});

export const CandidateTx = z.object({
  tx_id: TxId,
  reason: z.string(),
  expected_value: unit(),
  /** Its documents name who acted (a scheme-first lead's attributing entry): requested before anything else. */
  names_actor: z.boolean().default(false),
});

export const Neighbour = z.object({
  person_id: z.string(),
  relation: z.string(),
  why_not_to_blame: z.string().nullable().default(null),
});

/**
 * What a scheme-first lead is about before any document names a person: the supplier, employee record or payee
 * account the scheme runs through. The people who only keyed its entries are neighbours with relation "processor".
 */
export const LeadSubject = z.object({
  kind: z.enum(["supplier", "employee_record", "account"]),
  id: z.string(),
  label: z.string(),
});

export const Lead = z.object({
  lead_id: z.string(),
  dataset: Dataset,
  /** The suspect; empty on a scheme-first lead until a document names who acted (see `subject`). */
  person_id: z.string(),
  subject: LeadSubject.nullable().default(null),
  pattern_id: PatternId,
  hypothesis: z.string(),
  signals: z.array(Signal).default([]),
  suspicion_score: unit(),
  status: LeadStatus.default("open"),
  candidate_tx: z.array(CandidateTx).max(3).default([]),
  evidence_ids: z.array(z.string()).default([]),
  neighbours: z.array(Neighbour).default([]),
  created_at: timestamp().default(now),
  updated_at: timestamp().default(now),
});

export const ComparedTo = z.object({ source: z.string(), value: z.string() });

/** Where a quote sits on its page: PDF points, origin top-left (as a viewer draws the highlight). */
export const Bbox = z.object({ l: z.number(), t: z.number(), r: z.number(), b: z.number() });

export const EvidenceItem = z.object({
  evidence_id: z.string(),
  dataset: Dataset,
  lead_id: z.string().nullable().default(null),
  person_id: z.string().nullable().default(null),
  source: z.enum(["pbc", "zip"]),
  document_id: z.string().nullable().default(null),
  zip_path: z.string().nullable().default(null),
  tx_id: z.string().nullable().default(null),
  field: z.string(),
  extracted_value: z.string().nullable().default(null),
  compared_to: ComparedTo.nullable().default(null),
  stance: Stance,
  quote: z.string().max(500),
  extractor: z.enum(["rule", "llm", "human"]),
  confidence: unit(),
  page: z.int().nullable().default(null),
  /** Quote position on `page`, when the reader knew the layout (Docling). */
  bbox: Bbox.nullable().optional(),
});

export const Document = z.object({
  document_id: z.string(),
  dataset: Dataset,
  tx_ids: z.array(z.string()).default([]),
  filename: z.string(),
  content_type: z.string(),
  sha256: z.string().nullable().default(null),
  bytes: z.int().nullable().default(null),
  local_path: z.string().nullable().default(null),
  downloaded_at: timestamp().nullable().default(null),
});

export const Budget = z.object({ limit: z.int(), used_before: z.int(), used_after: z.int() });

export const Unavailable = z.object({ reference: z.string(), status: z.string(), reason: z.string() });

export const PbcLogEntry = z.object({
  ts: timestamp().default(now),
  dataset: Dataset,
  tx_ids: z.array(z.string()),
  reason: z.string(),
  lead_id: z.string().nullable().default(null),
  mode: PbcMode,
  units_charged: z.int().default(0),
  budget: Budget,
  idempotency_key: z.string(),
  http_status: z.int().nullable().default(null),
  request_id: z.string().nullable().default(null),
  document_ids: z.array(z.string()).default([]),
  unavailable: z.array(Unavailable).default([]),
  error: z.string().nullable().default(null),
});

export const SecondFactor = z.object({
  provider: z.literal("vonage_verify").default("vonage_verify"),
  request_id: z.string(),
  verified_at: timestamp().nullable().default(null),
});

export const Approval = z.object({
  phrase: z.string(),
  approved_by: z.string(),
  approved_at: timestamp().default(now),
  second_factor: SecondFactor.nullable().default(null),
});

export const AccusationResponse = z.object({
  accusation_id: z.string().nullable().default(null),
  correct: z.boolean().nullable().default(null),
  raw: z.record(z.string(), z.unknown()).default({}),
});

export const NeighbourCleared = z.object({ person_id: z.string(), reason: z.string() });

export const AccusationDraft = z.object({
  draft_id: z.string(),
  dataset: Dataset,
  lead_id: z.string(),
  name: z.string(),
  employee_id: z.string(),
  person_id: z.string(),
  transaction_ids: z.array(z.string()).min(1).max(100),
  /** Empty only while a prepared case still waits for its documents (`needs`); sending requires 1–20. */
  document_ids: z.array(z.string()).max(20),
  /** Prepared cases: the request(s) that must come back before the proof check can say proven. */
  needs: z.array(z.object({ tx_id: z.string(), reason: z.string() })).default([]),
  zip_paths: z.array(z.string()).default([]),
  evidence_ids: z.array(z.string()).default([]),
  neighbours_cleared: z.array(NeighbourCleared).default([]),
  reasoning: z.string().min(50).max(4000),
  status: DraftStatus.default("draft"),
  /** Who withdrew it, when and why (status "withdrawn"); shared with the team through ClickHouse Cloud. */
  withdrawal: z.object({ by: z.string(), at: z.string(), reason: z.string() }).nullable().optional(),
  approval: Approval.nullable().default(null),
  response: AccusationResponse.nullable().default(null),
  created_at: timestamp().default(now),
});

/** Exact organizer-facing fields. Local validation returns only these fields for human review. */
export const SubmissionPayload = z.strictObject({
  name: z.string().trim().min(1),
  employee_id: z.string().trim().min(1),
  transaction_ids: z.array(TxId).min(1).max(100),
  document_ids: z.array(z.string().min(1)).min(1).max(20),
  reasoning: z.string().trim().min(50).max(4000),
});
export const PayloadValidation = z.object({
  valid: z.boolean(),
  issues: z.array(z.string()),
  payload: SubmissionPayload.nullable(),
});
/** Proof check of a draft against received documents (apps/server/src/evidence/proof.ts). */
export const ProofVerdict = z.object({
  person_id: z.string(),
  verdict: z.enum(["proven", "strong", "insufficient"]),
  checks: z.array(
    z.object({
      id: z.string(),
      ok: z.boolean(),
      detail: z.string(),
      evidence_ids: z.array(z.string()),
      /** The cited documents the check rests on (opened from the check). */
      document_ids: z.array(z.string()).default([]),
    }),
  ),
  missing: z.array(z.string()),
});
/** A human releases a draft below "proven": the reason goes to the audit trail. */
export const ProofOverride = z.strictObject({
  verdict: z.enum(["strong", "insufficient"]),
  reason: z.string().trim().min(20).max(1000),
});
const ReviewParty = z.object({ person_id: z.string().nullable(), name: z.string() });
export const ExpenseReview = z.object({
  tx_id: TxId,
  claim_number: z.string(),
  claimant: ReviewParty.extend({ person_id: z.string() }),
  approver: ReviewParty,
  currency: z.string().regex(/^[A-Z]{3}$/),
  claim_quote: z.string(),
  receipt_quote: z.string(),
  claimed: z.number(),
  receipted: z.number(),
  difference: z.number(),
  claim_doc_id: z.string(),
  receipt_doc_id: z.string(),
  draft: AccusationDraft,
});
export type ExpenseReview = z.infer<typeof ExpenseReview>;
export type SubmissionPayload = z.infer<typeof SubmissionPayload>;
export type PayloadValidation = z.infer<typeof PayloadValidation>;
export type ProofVerdict = z.infer<typeof ProofVerdict>;
export type ProofOverride = z.infer<typeof ProofOverride>;

/** One Gemini call, written to the ClickHouse trail table llm_calls. */
export const LlmCall = z.object({
  call_id: z.string(),
  ts: timestamp().default(now),
  dataset: Dataset,
  purpose: z.enum(["extract", "hypothesis", "reasoning"]),
  model: z.string(),
  lead_id: z.string().nullable().default(null),
  document_id: z.string().nullable().default(null),
  input_tokens: z.int().default(0),
  output_tokens: z.int().default(0),
  latency_ms: z.int().default(0),
  ok: z.boolean().default(true),
  error: z.string().nullable().default(null),
});

// ---- HTTP API shapes (CONTRACTS.md "Backend HTTP API") -------------------

export const ConfigResponse = z.object({
  /** The dataset this answer is about: the configured one, or the team dataset the browser has open. */
  dataset: Dataset,
  /** The server's own dataset (AUDIT_CLUE_DATASET), whatever is open. */
  configured_dataset: Dataset,
  dry_run: z.boolean(),
  budget: z.object({ limit: z.int(), used: z.int(), remaining: z.int() }),
});

/** Lightweight metadata about the server's configured dataset (no chDB/detector work on read). */
export const ConfiguredDatasetResponse = z.object({
  dataset: Dataset,
  challenge: z.boolean(),
  env: z.enum(["local", "production"]),
  preview: z.boolean(),
});
export type ConfiguredDataset = z.infer<typeof ConfiguredDatasetResponse>;

export const EntryPersonRelation = z.enum(["preparer", "approver", "memo_employee", "sales_rep", "document"]);

export const LedgerEntry = z.object({
  tx_id: z.string(),
  posting_date: z.string(),
  source: z.string(),
  document_number: z.string(),
  memo: z.string(),
  preparer_id: z.string().nullable(),
  approver_id: z.string().nullable(),
  lines: z.array(
    z.object({
      line: z.int(),
      account: z.string(),
      debit: z.string().nullable(),
      credit: z.string().nullable(),
    }),
  ),
  persons: z.array(z.object({ person_id: z.string(), relation: EntryPersonRelation })),
  document_ids: z.array(z.string()),
});

/** Where a graph edge comes from: aggregated ledger entries, a records-zip file, a PBC document, or a person. */
export const GraphOrigin = z.enum(["ledger", "records", "document", "human"]);
export const GraphNode = z.object({
  id: z.string(),
  /** `registry` = company registry no. (`REG-…`). */
  type: z.enum(["person", "supplier", "customer", "entry", "document", "bank_account", "address", "registry"]),
  label: z.string(),
  /** Job title for people. */
  title: z.string().optional(),
  /** The person the case file is about. */
  focus: z.boolean().optional(),
});
export const GraphEdge = z.object({
  source: z.string(),
  target: z.string(),
  relation: z.string(),
  evidence_id: z.string().nullable(),
  tx_id: z.string().nullable(),
  /** Aggregated edges (e.g. "keyed 26 invoices"): sample of the entries behind it. */
  tx_ids: z.array(z.string()).optional(),
  /** Edge taken from a file in the records zip. */
  zip_path: z.string().nullable().optional(),
  count: z.number().optional(),
  amount: z.number().optional(),
  detail: z.string().optional(),
  /** `refutes` marks an exculpating link, e.g. a declared interest. */
  stance: Stance.optional(),
  /** Edge read from a PBC document: its ID and the verbatim text (≤ 500 chars) that states the link. */
  document_id: z.string().nullable().optional(),
  quote: z.string().max(500).nullable().optional(),
  origin: GraphOrigin.optional(),
});
export const Graph = z.object({ nodes: z.array(GraphNode), edges: z.array(GraphEdge) });

export const PersonCase = z.object({
  person: Person,
  leads: z.array(Lead),
  entries: z.array(LedgerEntry),
  graph: Graph,
});

export const PlannerNext = z.object({
  tx_ids: z.array(z.string()),
  lead_id: z.string().nullable(),
  reason: z.string(),
  expected_value: unit(),
  units: z.int(),
});

export const PLANNER_BATCH_LIMIT = 3;
export const PbcRequestBody = WbSendBody.extend({
  tx_ids: z.array(TxId).min(1).max(PLANNER_BATCH_LIMIT),
  reason: z.string().min(10),
  lead_id: z.string().nullable().default(null),
});

export const Role = z.enum(["admin", "auditor", "viewer"]);
export const UserStatus = z.enum(["pending", "active", "rejected", "disabled"]);
export const User = z.object({
  user_id: z.string(),
  email: z.string(),
  name: z.string(),
  role: Role,
  /** Last three digits of the 2FA phone; the number itself never leaves the server. */
  phone_hint: z.string(),
  active: z.boolean(),
  created_at: z.string(),
  created_by: z.string().nullable(),
  /** Self-signups start as pending until an admin approves (with a role) or rejects them. */
  status: UserStatus.default("active"),
  organisation: z.string().nullable().default(null),
  consent_at: z.string().nullable().default(null),
  approved_by: z.string().nullable().default(null),
  approved_at: z.string().nullable().default(null),
  /** The profile picture (`GET /api/users/{id}/avatar?v=…`, logged-in users only); null shows initials. */
  avatar_url: z.string().nullable().default(null),
});
/** A started Vonage Verify request (login second factor or accusation step-up). */
/** Public self-signup; the phone is verified (Vonage) before the account exists, then an admin approves it. */
export const SignupRequest = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email(),
  organisation: z.string().trim().min(2).max(160),
  phone: z.string().regex(/^\+\d{7,15}$/),
  method: z.enum(["password", "passkey"]),
  /** Required when method = password. */
  password: z.string().min(12).max(256).optional(),
  /** Terms + privacy; must be true, the server records time and text version. */
  consent: z.literal(true),
});
export const SignupResponse = z.object({
  signup_id: z.string(),
  phone_hint: z.string(),
  channels: z.array(z.string()).default(["sms"]),
  mock: z.boolean().default(false),
});
/** `phone_verified`: the passkey step is next; `submitted`: waiting for an admin. Same answer for a taken email. */
export const SignupStatus = z.object({
  status: z.enum(["pending", "phone_verified", "submitted", "rejected", "failed", "expired"]),
});
export const ApproveBody = z.object({ role: Role });
export const LoginResponse = z.object({
  challenge_id: z.string(),
  phone_hint: z.string(),
  /** Fallback chain in order, Vonage channel names, e.g. ["whatsapp_interactive", "sms", "voice"]. */
  channels: z.array(z.string()).default(["sms"]),
  /** Local mock: the code is in the server log and a tap can be simulated. */
  mock: z.boolean().default(false),
});
export const ChallengeStatus = z.enum(["pending", "approved", "rejected", "failed", "expired"]);
/** Polled by the browser while the user taps "yes" in WhatsApp; `user` is set once a login turns into a session. */
export const ChallengeStatusResponse = z.object({
  status: ChallengeStatus,
  channel: z.string().nullable().default(null),
  user: User.nullable().default(null),
});
/** Step-up for one accusation draft: approved by this user's second factor at most 10 minutes ago, not used yet. */
export const StepUpStatus = z.object({
  draft_id: z.string(),
  approved: z.boolean(),
  approved_at: z.string().nullable().default(null),
  expires_at: z.string().nullable().default(null),
});
export const Passkey = z.object({
  credential_id: z.string(),
  transports: z.array(z.string()).default([]),
  created_at: z.string(),
  last_used_at: z.string().nullable().default(null),
});
export const PasskeysResponse = z.object({ passkeys: z.array(Passkey) });
/** WebAuthn options for @simplewebauthn/browser plus the server ticket that names the stored challenge. */
export const WebauthnOptions = z.object({ ticket: z.string(), options: z.record(z.string(), z.unknown()) });
/** Passkey login: a session (`user`), or a Vonage challenge when login 2FA is on for passkeys. */
export const PasskeyLoginResponse = z.object({
  user: User.nullable().default(null),
  challenge: LoginResponse.nullable().default(null),
});
export const UserResponse = z.object({ user: User });
export const UsersResponse = z.object({ users: z.array(User) });
export const AuthEvent = z.object({
  ts: z.string(),
  user_id: z.string().nullable(),
  email: z.string().nullable(),
  event: z.string(),
  detail: z.string().nullable(),
});
export const AuthEventsResponse = z.object({ events: z.array(AuthEvent) });

// ---- Your account (/app/account) --------------------------------------------

export const ProfileUpdate = z.object({
  name: z.string().trim().min(2).max(120),
  organisation: z.string().trim().max(120).nullable(),
});
export const PasswordChange = z.object({
  current: z.string().min(1).max(256),
  next: z.string().min(12).max(256),
});
/** New 2FA phone (E.164); it is confirmed with the Verify chain on that number before it replaces the old one. */
export const PhoneChange = z.object({ phone: z.string().regex(/^\+\d{7,15}$/) });
export const AccountSession = z.object({
  /** Short handle for ending this session; never the session token. */
  session_id: z.string(),
  created_at: z.string(),
  expires_at: z.string(),
  user_agent: z.string().nullable(),
  ip: z.string().nullable(),
  current: z.boolean(),
});
export const SessionsResponse = z.object({ sessions: z.array(AccountSession) });
/** How this account signs in: what the second factor sends and whether a password still logs in. */
export const AccountSecurity = z.object({
  has_password: z.boolean(),
  /** With a passkey, the password no longer logs in (README: auth). */
  password_signs_in: z.boolean(),
  passkeys: z.int(),
  phone_hint: z.string(),
  /** Verify fallback chain in order, Vonage channel names. */
  channels: z.array(z.string()),
  /** Whether a passkey login also asks for the phone. */
  passkey_login_2fa: z.boolean(),
});
export const PersonSummary = z.object({
  person_id: z.string(),
  name: z.string(),
  title: z.string(),
  department: z.string(),
});
export const PeopleResponse = z.array(PersonSummary);

export const LogResponse = z.object({
  pbc: z.array(PbcLogEntry),
  accusations: z.array(AccusationDraft),
  llm: z.array(LlmCall),
});

// ---- Figures drawn by F13 Espresso (server API; no screen since the admin became Evaluation) ----------

/** Label languages Espresso accepts (F13 Espresso API, "Limits"). */
export const ESPRESSO_LANGUAGES = [
  "en",
  "fr",
  "de",
  "es",
  "it",
  "pt-PT",
  "pt-BR",
  "nl",
  "ca",
  "eu",
  "gl",
  "cy",
  "ga",
  "mt",
  "sv",
  "da",
  "nb",
  "fi",
  "is",
  "pl",
  "cs",
  "sk",
  "hu",
  "sl",
  "hr",
  "ro",
  "et",
  "lv",
  "lt",
  "bg",
  "sr",
  "sr-Latn",
  "bs",
  "mk",
  "sq",
  "el",
  "tr",
  "uk",
  "ru",
  "be",
  "zh-Hans",
  "zh-Hant",
  "ja",
  "ko",
  "id",
  "ms",
  "fil",
  "vi",
  "th",
  "hi",
  "bn",
  "ar",
  "fa",
  "ur",
  "he",
] as const;
export const EspressoLanguage = z.enum(ESPRESSO_LANGUAGES);

/** What to draw. `labels`/`language` shape drawings only; `photo` drawings and diagrams. */
export const FigureRequest = z.object({
  request: z.string().trim().min(3).max(8000),
  labels: z.boolean().default(true),
  language: EspressoLanguage.default("en"),
  photo: z.boolean().default(false),
  /** Draw again even when the same request was drawn before. */
  fresh: z.boolean().default(false),
});

export const FigureStatus = z.enum(["pending", "done", "error"]);

export const Figure = z.object({
  figure_id: z.string(),
  dataset: Dataset,
  status: FigureStatus,
  request: z.string(),
  labels: z.boolean(),
  language: EspressoLanguage,
  photo: z.boolean(),
  preset_id: z.string().nullable(),
  created_at: timestamp(),
  finished_at: timestamp().nullable(),
  latency_ms: z.int().nullable(),
  svg_bytes: z.int().nullable(),
  has_photo: z.boolean(),
  error: z.object({ status: z.int().nullable(), code: z.string(), message: z.string() }).nullable(),
});

/** A figure built from this dataset's own data; the server writes the request text. */
export const FigurePreset = z.object({
  preset_id: z.string(),
  title: z.string(),
  description: z.string(),
  request: z.string().nullable(),
  /** Why this preset can't be drawn yet (e.g. no leads), else null. */
  unavailable: z.string().nullable(),
  figure: Figure.nullable(),
});

export const EspressoStatus = z.object({
  configured: z.boolean(),
  reachable: z.boolean(),
  key_expires: z.string().nullable(),
  error: z.string().nullable(),
});

export type Dataset = z.infer<typeof Dataset>;
export type PatternId = z.infer<typeof PatternId>;
export type LeadStatus = z.infer<typeof LeadStatus>;
export type Person = z.infer<typeof Person>;
export type Signal = z.infer<typeof Signal>;
export type Lead = z.infer<typeof Lead>;
export type LeadSubject = z.infer<typeof LeadSubject>;
export type EvidenceItem = z.infer<typeof EvidenceItem>;
export type Bbox = z.infer<typeof Bbox>;
export type Document = z.infer<typeof Document>;
export type Unavailable = z.infer<typeof Unavailable>;
export type PbcLogEntry = z.infer<typeof PbcLogEntry>;
export type AccusationDraft = z.infer<typeof AccusationDraft>;
export type LlmCall = z.infer<typeof LlmCall>;
export type ConfigResponse = z.infer<typeof ConfigResponse>;
export type Role = z.infer<typeof Role>;
export type UserStatus = z.infer<typeof UserStatus>;
export type SignupResponse = z.infer<typeof SignupResponse>;
export type User = z.infer<typeof User>;
export type AuthEvent = z.infer<typeof AuthEvent>;
export type AccountSession = z.infer<typeof AccountSession>;
export type AccountSecurity = z.infer<typeof AccountSecurity>;
export type LoginResponse = z.infer<typeof LoginResponse>;
export type ChallengeStatusResponse = z.infer<typeof ChallengeStatusResponse>;
export type StepUpStatus = z.infer<typeof StepUpStatus>;
export type Passkey = z.infer<typeof Passkey>;
export type PersonSummary = z.infer<typeof PersonSummary>;
export type LedgerEntry = z.infer<typeof LedgerEntry>;
export type Graph = z.infer<typeof Graph>;
export type GraphOrigin = z.infer<typeof GraphOrigin>;
export type GraphNode = z.infer<typeof GraphNode>;
export type GraphEdge = z.infer<typeof GraphEdge>;
export type PersonCase = z.infer<typeof PersonCase>;
export type PlannerNext = z.infer<typeof PlannerNext>;
export type LogResponse = z.infer<typeof LogResponse>;
export type EspressoLanguage = z.infer<typeof EspressoLanguage>;
export type FigureRequest = z.infer<typeof FigureRequest>;
export type Figure = z.infer<typeof Figure>;
export type FigurePreset = z.infer<typeof FigurePreset>;
export type EspressoStatus = z.infer<typeof EspressoStatus>;

export * from "./workbench.ts";
export * from "./evaluation.ts";
export * from "./synthetic-evaluation.ts";
export * from "./practice-results.ts";
export * from "./criteria.ts";
export * from "./second-opinion.ts";

/** Schemas written to contracts/*.schema.json. */
export const SCHEMAS = {
  person: Person,
  lead: Lead,
  evidence: EvidenceItem,
  document: Document,
  pbc_log: PbcLogEntry,
  accusation: AccusationDraft,
  llm_call: LlmCall,
} as const;

/** GET/POST /api/wb/drafts/:draft_id/accuse: every gate a send needs, and the exact JSON /accuse would receive. */
export const AccuseGateId = z.enum([
  "production",
  "challenge",
  "switch",
  "token",
  "proven",
  "stepup",
  "documents",
  "payload",
  "staff",
]);
export const AccuseStatus = z.object({
  draft_id: z.string(),
  can_send: z.boolean(),
  /** True on a laptop (AUDIT_CLUE_ENV=local): the payload is a preview, nothing is ever sent from here. */
  preview_only: z.boolean(),
  gates: z.array(z.object({ id: AccuseGateId, ok: z.boolean(), detail: z.string() })),
  payload: z.object({
    name: z.string(),
    employee_id: z.string(),
    transaction_ids: z.array(z.string()),
    document_ids: z.array(z.string()),
    reasoning: z.string(),
  }),
  needs: z.array(z.object({ tx_id: z.string(), reason: z.string() })),
});
export type AccuseStatus = z.infer<typeof AccuseStatus>;
export const AccuseResult = z.object({
  draft_id: z.string(),
  http_status: z.number(),
  accusation_id: z.string().nullable(),
  sent: z.boolean(),
});
export type AccuseResult = z.infer<typeof AccuseResult>;
