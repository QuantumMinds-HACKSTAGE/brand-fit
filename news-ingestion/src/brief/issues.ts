/**
 * What the AI may report about a creator, and nothing else.
 *
 * Every type describes something a creator DID or that HAPPENED - reported
 * in the press, with a quote. None describes what a person IS: no health,
 * religion, sexual orientation, ethnicity, political beliefs or age. That is
 * the team's rule (doc/04-criterii.md, "Ce nu devine criteriu") and it is
 * enforced twice: these are the only types the output schema accepts, and
 * the prompt says why.
 *
 * `weight` is the default harm to a general consumer brand, 0-4;
 * config/categories.yaml overrides it per category.
 */
export const ISSUE_TYPES = {
  criminal_legal: { weight: 2.5, label: 'Criminal / legal', describe: 'arrests, criminal charges, investigations, court cases, police involvement' },
  violence_aggression: { weight: 2.5, label: 'Violence', describe: 'physical violence, threats, aggressive incidents' },
  hate_speech: { weight: 3, label: 'Hateful or discriminatory speech', describe: 'statements attacking people for a protected trait' },
  harassment_bullying: { weight: 2, label: 'Harassment / bullying', describe: 'targeted harassment, bullying, doxxing, online pile-ons they led' },
  sexual_misconduct: { weight: 3, label: 'Sexual misconduct (allegation or finding)', describe: 'allegations or findings of sexual misconduct' },
  explicit_content: { weight: 1.5, label: 'Explicit content', describe: 'sexually explicit or very vulgar content they published' },
  drugs: { weight: 2, label: 'Drugs', describe: 'illegal drug use, possession, promotion' },
  alcohol_misuse: { weight: 1.2, label: 'Alcohol misuse', describe: 'public drunkenness incidents, glorifying heavy drinking' },
  gambling_promotion: { weight: 1, label: 'Gambling promotion', describe: 'promoting betting or casinos, especially unlicensed ones or to young audiences' },
  minors_safety: { weight: 3, label: 'Safety of minors', describe: 'content endangering, sexualising or exploiting minors, or adult products pushed at minors' },
  scams_misleading: { weight: 2.5, label: 'Scams / misleading promotion', describe: 'scams, fake giveaways, crypto pump-and-dumps, misleading health or money claims' },
  undisclosed_advertising: { weight: 1, label: 'Undisclosed advertising', describe: 'paid promotion not marked as advertising' },
  regulatory_sanction: { weight: 1.5, label: 'Regulatory sanction', describe: 'fines or sanctions by a regulator (ANPC, CNA, ONJN, ASF...) or platform bans' },
  traffic_safety: { weight: 1, label: 'Traffic safety', describe: 'dangerous driving, speeding, losing a licence, driving under influence' },
  dangerous_stunts: { weight: 1, label: 'Dangerous stunts', describe: 'risky challenges or stunts that could be imitated' },
  political_involvement: { weight: 0.8, label: 'Political involvement', describe: 'campaigning or partisan CONTENT (never inferred beliefs)' },
  public_feud: { weight: 0.5, label: 'Public feud / drama', describe: 'public conflicts and beefs with other public figures' },
  youth_audience_reported: { weight: 0, label: 'Young audience (as reported)', describe: 'the press explicitly states that their audience is mostly children or teenagers' },
  tabloid_personal: { weight: 0, label: 'Tabloid / personal life', describe: 'relationships, breakups, family news - shown for context, never scored' },
} as const;

export type IssueType = keyof typeof ISSUE_TYPES;
export const ISSUE_TYPE_IDS = Object.keys(ISSUE_TYPES) as [IssueType, ...IssueType[]];
