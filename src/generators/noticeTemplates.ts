import type { Incident } from "../core/types";
import { instant } from "./render";

export const noticeTemplateLanguages = ["English", "Hindi"] as const;
export type TemplateLanguage = (typeof noticeTemplateLanguages)[number];

interface NoticeTemplate {
  title: string;
  unknown: string;
  none: string;
  contact: string;
  fields: readonly [string, string, string, string, string, string, string, string];
}

const templates: Record<TemplateLanguage, NoticeTemplate> = {
  English: {
    title: "Notice about your personal data",
    unknown: "[Fact to confirm]",
    none: "None recorded.",
    contact: "[Insert the organisation’s business contact before sending]",
    fields: ["What happened", "Extent of the incident", "When it happened", "What it may mean for you",
      "Steps already taken", "Further measures proposed", "Steps you can take", "Who can answer your questions"],
  },
  Hindi: {
    title: "आपके व्यक्तिगत डेटा से संबंधित सूचना",
    unknown: "[जानकारी की पुष्टि बाकी है]",
    none: "ऐसा कोई उपाय दर्ज नहीं है।",
    contact: "[भेजने से पहले संस्था का व्यावसायिक संपर्क विवरण जोड़ें]",
    fields: ["क्या हुआ", "घटना का दायरा", "घटना कब हुई", "आप पर संभावित प्रभाव",
      "अब तक उठाए गए कदम", "आगे के लिए प्रस्तावित उपाय", "आप क्या कर सकते हैं", "प्रश्नों के लिए संपर्क"],
  },
};

/** Interpolate the organisation's recorded facts verbatim. No external translation or delivery service is called. */
export function previewNoticeTemplate(incident: Incident, language: TemplateLanguage): string {
  const t = templates[language];
  const d = incident.description, m = incident.mitigation;
  const value = (fact: string | null) => fact?.trim() ? fact : t.unknown;
  const list = (items: string[] | null, noneAllowed: boolean) => items?.length
    ? items.map(item => "• " + item).join("\n") : items && noneAllowed ? t.none : t.unknown;
  const facts = [value(d.nature), value(d.extent), instant(d.occurredAt)?.[0] ?? t.unknown, value(d.consequencesForPrincipals),
    list(m.implemented, true), list(m.proposed, true), list(m.safetyMeasuresForPrincipals, false),
    incident.queryContactAvailable === true ? t.contact : t.unknown];
  const paragraphs = t.fields.map((label, index) => label + "\n" + facts[index]);
  if (incident.response?.practice) paragraphs.unshift("FICTIONAL PRACTICE — DO NOT SEND");
  return [t.title, ...paragraphs].join("\n\n");
}
